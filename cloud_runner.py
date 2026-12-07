"""Executa um lote já recebido do Blob no mesmo motor usado pelo servidor local."""
import sys
import zipfile
from pathlib import Path

from jobs import child, finish, read, write
from motor import Cancelled, media_parts

def run(folder):
    job = read(folder / "job.json")
    valid, problems = [], []
    count = expanded = 0
    for name in job["files"]:
        path = folder / "entrada" / name
        try:
            if path.suffix.lower() == ".zip":
                with zipfile.ZipFile(path) as archive:
                    entries = archive.infolist()
                    media = [e for e in entries if not e.is_dir() and media_parts(e.filename)]
                    size = sum(e.file_size for e in media)
                    if (not media or len(entries) > 5000 or count + len(media) > 100
                            or expanded + size > job["max_bytes"] * 2 or any(e.flag_bits & 1 for e in media)):
                        raise ValueError("ZIP vazio, protegido ou acima do limite de extração.")
                count += len(media)
                expanded += size
            else:
                if count >= 100:
                    raise ValueError("Limite de 100 mídias por lote.")
                count += 1
            valid.append(name)
        except (ValueError, zipfile.BadZipFile) as exc:
            problems.append(f"{path.name}: {exc}")
    job["files"] = valid
    write(folder / "job.json", job)
    if valid:
        child(folder)
        state, detail = read(folder / "conclusao.json")
    else:
        state, detail = "falhou", "Nenhuma mídia válida."
    if problems:
        state = "parcial" if state == "pronto" else state
        detail += " " + " ".join(problems)[:1200]
    return state, detail

if __name__ == "__main__":
    folder = Path(sys.argv[1])
    try:
        state, detail = run(folder)
    except Cancelled:
        state, detail = "cancelado", "Lote cancelado."
    except Exception:
        import traceback
        traceback.print_exc()
        state, detail = "falhou", "O motor foi interrompido durante a aula."
    finish(folder, state, detail)

