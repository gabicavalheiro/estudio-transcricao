"""Transcreve mídias avulsas e em ZIP, preservando a estrutura das pastas."""

from __future__ import annotations

import re
import tempfile
import threading
import unicodedata
import zipfile
from collections import Counter
from pathlib import Path
from typing import Callable


MEDIA_EXTENSIONS = {
    ".mp4", ".mov", ".mkv", ".avi", ".wmv", ".webm", ".m4v",
    ".mpg", ".mpeg", ".3gp", ".mp3", ".wav", ".m4a", ".aac",
    ".flac", ".ogg", ".opus",
}
WINDOWS_RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}
STOP_WORDS = {
    "a", "ao", "aos", "as", "com", "como", "da", "das", "de", "do", "dos",
    "e", "em", "é", "era", "essa", "esse", "esta", "este", "eu", "foi",
    "há", "isso", "já", "mais", "mas", "me", "muito", "na", "nas", "não",
    "no", "nos", "o", "os", "ou", "para", "pela", "pelo", "por", "porque",
    "que", "se", "sem", "ser", "seu", "sua", "são", "tem", "um", "uma",
    "você", "we", "the", "and", "of", "to", "in", "is", "it", "for", "on",
}


class Cancelled(Exception):
    """Interrupção solicitada entre arquivos ou segmentos."""


def safe_part(value: str) -> str:
    """Converte um componente de nome ZIP em nome válido no Windows."""
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", value).strip(" .")
    if not value:
        value = "sem_nome"
    if value.split(".")[0].upper() in WINDOWS_RESERVED:
        value = f"_{value}"
    return value


def media_parts(zip_name: str) -> tuple[str, ...] | None:
    normalized = zip_name.replace("\\", "/")
    parts = normalized.split("/")
    if normalized.startswith("/") or any(part in ("", ".", "..") for part in parts):
        return None
    if Path(parts[-1]).suffix.lower() not in MEDIA_EXTENSIONS:
        return None
    return tuple(safe_part(part) for part in parts)


def make_summary(transcript: str, max_sentences: int = 3, max_chars: int = 600) -> str:
    """Seleciona frases representativas do texto, em ordem original."""
    text = re.sub(r"\s+", " ", transcript).strip()
    if not text:
        return "Nenhuma fala foi identificada."
    sentences = [item.strip() for item in re.split(r"(?<=[.!?])\s+", text) if item.strip()]
    if len(sentences) == 1:
        return text[:max_chars].rstrip() + ("…" if len(text) > max_chars else "")
    tokens = [re.findall(r"\b[^\W\d_]{3,}\b", unicodedata.normalize("NFC", sentence).lower()) for sentence in sentences]
    frequencies = Counter(word for words in tokens for word in words if word not in STOP_WORDS)
    rankings = []
    for index, words in enumerate(tokens):
        useful = [word for word in words if word not in STOP_WORDS]
        score = sum(frequencies[word] for word in set(useful)) / max(len(useful), 1) ** 0.5
        rankings.append((score, index))
    selected = sorted(index for _, index in sorted(rankings, reverse=True)[:max_sentences])
    summary = " ".join(sentences[index] for index in selected)
    if len(summary) > max_chars:
        summary = summary[:max_chars].rsplit(" ", 1)[0].rstrip() + "…"
    return summary


def unique_folder(parent: Path, name: str) -> Path:
    candidate = parent / safe_part(name)
    suffix = 2
    while candidate.exists():
        candidate = parent / f"{safe_part(name)} ({suffix})"
        suffix += 1
    candidate.mkdir(parents=True)
    return candidate


def atomic_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    try:
        temporary.write_text(content, encoding="utf-8")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def audio_blocks(media, stop):
    """Decodifica só a faixa de áudio; divide perto de uma pausa a cada minuto."""
    try:
        import av
    except ImportError as exc:
        raise RuntimeError("O leitor de áudio PyAV não carregou neste Python. Verifique a instalação no servidor. "
                           f"Detalhe: {exc}") from exc
    import numpy as np

    try:
        container = av.open(str(media))
    except av.error.InvalidDataError as exc:
        raise ValueError("Formato inválido ou arquivo incompleto. Verifique se o vídeo abre no reprodutor.") from exc
    with container:
        if not container.streams.audio:
            raise ValueError("Este arquivo não contém uma faixa de áudio.")
        stream = container.streams.audio[0]
        duration = float(stream.duration * stream.time_base) if stream.duration else (container.duration or 0) / av.time_base
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        frames = []
        count = consumed = 0
        from itertools import chain
        for frame in chain(container.decode(stream), (None,)):
            if stop.is_set():
                raise Cancelled()
            if frame is not None:
                frame.pts = None
            for mono in resampler.resample(frame):
                data = mono.to_ndarray().reshape(-1)
                frames.append(data)
                count += len(data)
            if count >= 60 * 16000:
                block = np.concatenate(frames)
                # Encerra na janela de 20 ms mais silenciosa dos últimos dois segundos.
                tail = block[58 * 16000:60 * 16000].reshape(-1, 320)
                cut = 58 * 16000 + int(np.argmin((tail * tail).mean(axis=1))) * 320 + 160
                yield block[:cut], consumed / 16000, duration
                consumed += cut
                frames = [block[cut:]]
                count = len(block) - cut
        if count:
            yield np.concatenate(frames), consumed / 16000, duration
        elif not consumed:
            raise ValueError("A faixa de áudio está vazia.")


def process_archives(
    sources: list[Path],
    destination: Path,
    model_name: str,
    language: str | None,
    report: Callable[[str, object], None],
    cancel: threading.Event,
    transcribe: Callable[[Path, str | None, threading.Event], str] | None = None,
) -> tuple[int, int]:
    """Processa ZIPs e mídias avulsas sem extrair caminhos arbitrários."""
    destination.mkdir(parents=True, exist_ok=True)
    jobs: list[tuple[Path, zipfile.ZipInfo | None, tuple[str, ...]]] = []
    invalid_archives = 0
    for source_path in sources:
        if source_path.suffix.lower() == ".zip":
            try:
                with zipfile.ZipFile(source_path) as archive:
                    entries = archive.infolist()
            except (OSError, zipfile.BadZipFile) as exc:
                invalid_archives += 1
                report("log", f"Não foi possível ler {source_path.name}: {exc}")
                continue
            for info in entries:
                if info.is_dir() or "__MACOSX" in Path(info.filename).parts or Path(info.filename).name.startswith("._"):
                    continue
                parts = media_parts(info.filename)
                if parts is not None:
                    jobs.append((source_path, info, parts))
        elif source_path.suffix.lower() in MEDIA_EXTENSIONS:
            jobs.append((source_path, None, (safe_part(source_path.name),)))
    report("total", len(jobs))
    if not jobs:
        report("log", "Nenhum vídeo ou áudio compatível foi encontrado.")
        return 0, invalid_archives

    if transcribe is None:
        model = None

        def transcribe(media, selected_language, stop):
            nonlocal model
            with media.open("rb") as reader:
                if reader.read(4) == bytes.fromhex("00051607"):
                    raise ValueError("Arquivo auxiliar do macOS, sem áudio. Selecione o vídeo original ou o ZIP que o contém.")
            pieces = []
            for samples, offset, duration in audio_blocks(media, stop):
                if model is None:
                    from faster_whisper import BatchedInferencePipeline, WhisperModel
                    from huggingface_hub.errors import LocalEntryNotFoundError
                    report("status", f"Carregando modelo {model_name}…")
                    try:
                        model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
                    except (FileNotFoundError, LocalEntryNotFoundError):
                        report("status", f"Baixando modelo {model_name} para o primeiro uso…")
                        model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=4)

                    if model_name == "tiny":
                        model = BatchedInferencePipeline(model=model)

                def progress(seconds):
                    fraction = min(seconds / duration, 0.99) if duration else 0
                    label = f"{media_name} — {int(seconds)//60}:{int(seconds)%60:02d} de áudio"
                    if duration:
                        label += f" / {int(duration)//60}:{int(duration)%60:02d}"
                    report("position", (index - 1 + fraction, label))

                progress(offset)
                segments, details = model.transcribe(samples, language=selected_language,
                    beam_size=1 if model_name == "tiny" else 5, vad_filter=True,
                    condition_on_previous_text=False, no_repeat_ngram_size=3,
                    **({"batch_size": 4} if model_name == "tiny" else {}))
                for segment in segments:
                    if stop.is_set():
                        raise Cancelled()
                    pieces.append(segment.text.strip())
                    progress(offset + segment.end)
                if selected_language is None and pieces and details.language_probability > 0.8:
                    selected_language = details.language
                progress(offset + len(samples) / 16000)
            return " ".join(pieces)

    folders: dict[Path, Path] = {}
    used_names: set[Path] = set()
    completed, failed = 0, invalid_archives
    for index, (source_path, info, parts) in enumerate(jobs, 1):
        if cancel.is_set():
            raise Cancelled()
        if info is not None and source_path not in folders:
            folders[source_path] = unique_folder(destination, source_path.stem)
        root = folders[source_path] if info is not None else destination
        relative_parent = Path(*parts[:-1]) if len(parts) > 1 else Path()
        base = safe_part(Path(parts[-1]).stem)
        relative_base = relative_parent / base
        suffix = 2
        while (root / relative_base in used_names or
               (root / relative_base.parent / f"{relative_base.name}.transcricao.txt").exists() or
               (root / relative_base.parent / f"{relative_base.name}.resumo.txt").exists()):
            relative_base = relative_parent / f"{base} ({suffix})"
            suffix += 1
        used_names.add(root / relative_base)
        transcript_file = root / relative_base.parent / f"{relative_base.name}.transcricao.txt"
        summary_file = root / relative_base.parent / f"{relative_base.name}.resumo.txt"
        media_name = info.filename if info is not None else source_path.name
        report("log", f"[{index}/{len(jobs)}] {source_path.name}" + (f" → {media_name}" if info is not None else ""))
        try:
            if info is None:
                transcript = transcribe(source_path, language, cancel).strip()
            else:
                with zipfile.ZipFile(source_path) as archive:
                    with tempfile.TemporaryDirectory(prefix="transcritor_zip_") as temp_dir:
                        temp_media = Path(temp_dir) / f"midia{Path(parts[-1]).suffix.lower()}"
                        with archive.open(info) as src, temp_media.open("wb") as dst:
                            while True:
                                if cancel.is_set():
                                    raise Cancelled()
                                chunk = src.read(1024 * 1024)
                                if not chunk:
                                    break
                                dst.write(chunk)
                        transcript = transcribe(temp_media, language, cancel).strip()
            if cancel.is_set():
                raise Cancelled()
            atomic_text(transcript_file, transcript + "\n" if transcript else "Nenhuma fala foi identificada.\n")
            atomic_text(summary_file, make_summary(transcript) + "\n")
            if transcript:
                report("transcript_ready", transcript_file)
            else:
                report("log", f"{media_name}: nenhuma fala identificada.")
            completed += 1
        except Cancelled:
            raise
        except Exception as exc:
            failed += 1
            report("log", f"Erro em {media_name}: {exc}")
        report("progress", index)
    return completed, failed


