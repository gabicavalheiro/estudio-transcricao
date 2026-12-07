"""Fila de uma instância. O motor de IA roda em um processo separado por lote."""
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
import zipfile
from pathlib import Path

from motor import Cancelled, process_archives

DATA = Path(os.environ.get("DATA_DIR", "./dados")).resolve()
ROOT = DATA / "lotes"
TERMINAL = {"pronto", "parcial", "falhou", "cancelado"}
TTL = 24 * 3600
LOCK = threading.Lock()
WAKE = threading.Event()


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def write(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf8")
    os.replace(tmp, path)


def folders():
    return [p for p in ROOT.iterdir() if p.is_dir() and (p / "job.json").is_file()]


def snapshot(folder):
    job = read(folder / "job.json")
    path = folder / "progress.json"
    if path.exists():
        job.update(read(path))
    return job


def finish(folder, status, detail):
    out = folder / "textos"
    files = sorted(out.rglob("*.txt")) if out.exists() else []
    if files:
        dest = folder / "resultado.zip"
        with zipfile.ZipFile(dest.with_suffix(".tmp"), "w", zipfile.ZIP_DEFLATED) as z:
            for f in files:
                z.write(f, f.relative_to(out))
        dest.with_suffix(".tmp").replace(dest)
    shutil.rmtree(folder / "entrada", ignore_errors=True)
    with LOCK:
        job = read(folder / "job.json")
        job.update(state=status, detail=detail, finished=time.time(), outputs=len(files))
        write(folder / "job.json", job)


def child(folder):
    from roteiros import create_lessons
    job = read(folder / "job.json")
    out = folder / "textos"
    out.mkdir(exist_ok=True)
    transcripts = []
    state = dict(stage="Transcrição", current=0, total=0, message="Lendo arquivos…", log=[])
    class Stop:
        def is_set(self):
            return (folder / "cancelar").exists()
    stop = Stop()

    def check():
        if stop.is_set():
            raise Cancelled()

    def report(kind, value):
        if kind == "transcript_ready":
            transcripts.append(value)
            return
        if kind == "total":
            state.update(total=value, current=0)
        elif kind in ("position", "progress"):
            if kind == "position":
                state["current"], state["message"] = value
            else:
                state["current"] = value
        elif kind == "log":
            state["log"] = (state["log"] + [str(value).replace(str(out) + os.sep, "")])[-40:]
        elif kind == "status":
            state["message"] = str(value)
        write(folder / "progress.json", state)

    sources = [folder / "entrada" / f for f in job["files"]]
    texts = [f for f in sources if f.suffix.lower() == ".txt"]
    media = [f for f in sources if f not in texts]
    completed = failed = scripts = 0
    if media:
        completed, failed = process_archives(media, out, job["model"], job["language"], report, stop)
    for f in texts:
        check()
        new = out / ("Textos importados " + uuid.uuid4().hex[:6]) / f.name
        new.parent.mkdir()
        shutil.copyfile(f, new)
        transcripts.append(new)
    if transcripts and job["scripts"]:
        state.update(stage="Roteiros", message="Preparando as aulas…")
        scripts, errors = create_lessons(transcripts, report, check, skip_duplicates=False)
        failed += errors
    detail = f"{completed} transcrição(ões) · {scripts} roteiro(s) · {failed} falha(s)"
    state_name = "pronto" if not failed else "parcial"
    if not any(out.rglob("*.txt")):
        state_name = "falhou"
        if not failed:
            detail = "Nenhuma mídia compatível encontrada no lote."
    write(folder / "conclusao.json", [state_name, detail])


def worker():
    while True:
        try:
            selected = None
            with LOCK:
                for f in sorted(folders(), key=lambda x: read(x / "job.json")["created"]):
                    j = read(f / "job.json")
                    if j["state"] in TERMINAL and time.time() - j["finished"] > TTL:
                        shutil.rmtree(f)
                    elif j["state"] == "fila" and selected is None:
                        selected = f
                        j["state"] = "processando"
                        write(f / "job.json", j)
            if selected is None:
                WAKE.wait(30)
                WAKE.clear()
                continue
            if (selected / "cancelar").exists():
                finish(selected, "cancelado", "Lote cancelado.")
                continue
            try:
                with (selected / "motor.log").open("ab") as log:
                    proc = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), str(selected)],
                                            stdout=log, stderr=log)
                    while proc.poll() is None:
                        time.sleep(.5)
                        if (selected / "cancelar").exists():
                            try:
                                proc.wait(timeout=3)
                            except subprocess.TimeoutExpired:
                                proc.kill()
                                proc.wait()
                            break
                if (selected / "cancelar").exists():
                    finish(selected, "cancelado", "Lote cancelado. Os textos concluídos estão disponíveis.")
                elif proc.returncode == 0 and (selected / "conclusao.json").exists():
                    finish(selected, *read(selected / "conclusao.json"))
                else:
                    finish(selected, "falhou", "O motor foi interrompido. Consulte os avisos e os textos já concluídos.")
            except Exception:
                import traceback
                traceback.print_exc()
                finish(selected, "falhou", "O servidor não conseguiu concluir o processamento.")
        except Exception:
            import traceback
            traceback.print_exc()
            time.sleep(2)


def start():
    ROOT.mkdir(parents=True, exist_ok=True)
    for folder in folders():
        if read(folder / "job.json")["state"] == "processando":
            finish(folder, "falhou", "O servidor reiniciou. Os textos concluídos foram recuperados.")
    threading.Thread(target=worker, daemon=True).start()


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    try:
        child(folder)
    except Cancelled:
        write(folder / "conclusao.json", ["cancelado", "Lote cancelado."])
    except Exception as exc:
        import traceback
        traceback.print_exc()
        write(folder / "conclusao.json", ["falhou", f"Falha no processamento ({type(exc).__name__}). Consulte o log do servidor."])

