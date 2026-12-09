import hmac
import os
import re
import secrets
import shutil
import threading
import time
import uuid
import zipfile
from collections import deque
from pathlib import Path

from flask import Flask, abort, jsonify, redirect, render_template, request, send_file, session, url_for
from waitress import serve
import jobs
from motor import MEDIA_EXTENSIONS, safe_part, media_parts

app = Flask(__name__)
password = os.getenv("APP_PASSWORD", "")
if len(password) < 12:
    raise SystemExit("Defina APP_PASSWORD com pelo menos 12 caracteres antes de iniciar.")
jobs.DATA.mkdir(parents=True, exist_ok=True)
key_path = jobs.DATA / "session.key"
if not key_path.exists():
    with key_path.open("xb") as key:
        key.write(secrets.token_bytes(48))
app.secret_key = hmac.digest(key_path.read_bytes(), password.encode(), "sha256")
LIMIT = int(os.getenv("UPLOAD_MB", "1024")) * 1024**2
app.config.update(MAX_CONTENT_LENGTH=LIMIT, MAX_FORM_PARTS=140,
                  SESSION_COOKIE_SECURE=os.getenv("HTTPS_ONLY", "1") == "1",
                  SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax")
LIMIT_UPLOAD = threading.BoundedSemaphore(2)
attempts = deque(maxlen=60)
login_lock = threading.Lock()
ALLOWED = MEDIA_EXTENSIONS | {".txt", ".zip"}


@app.before_request
def guard():
    if request.endpoint in ("static", "health"):
        return
    session.setdefault("csrf", secrets.token_urlsafe(24))
    if request.endpoint != "login" and "owner" not in session:
        return (jsonify(error="Entre novamente para continuar."), 401) if request.path.startswith("/api") else redirect("/entrar")
    if request.method == "POST":
        supplied = request.headers.get("X-CSRF-Token") or (request.form.get("csrf", "") if request.endpoint != "create" else "")
        if not secrets.compare_digest(supplied.encode(), session["csrf"].encode()):
            abort(403)


@app.after_request
def headers(response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["X-Frame-Options"] = "DENY"
    return response


@app.get("/healthz")
def health():
    return {"ok": True}


@app.route("/entrar", methods=["GET","POST"])
def login():
    error = None
    if request.method == "POST":
        now = time.monotonic()
        with login_lock:
            while attempts and now - attempts[0] > 60:
                attempts.popleft()
            if len(attempts) >= 30:
                return render_template("login.html", error="Muitas tentativas. Aguarde um minuto."), 429
            valid = hmac.compare_digest(request.form.get("senha","").encode(), password.encode())
            if not valid:
                attempts.append(now)
        if valid:
            owner = session.get("owner", secrets.token_hex(24))
            session.clear()
            session.update(owner=owner, csrf=secrets.token_urlsafe(24))
            return redirect("/")
        error = "Senha incorreta."
    return render_template("login.html", error=error)


@app.post("/sair")
def logout():
    session.clear()
    return redirect("/entrar")


@app.get("/")
def home():
    return render_template("index.html", limit=LIMIT//1024**2, accept=",".join(sorted(ALLOWED)))


def owned(job_id):
    if not re.fullmatch(r"[0-9a-f]{32}",job_id):
        abort(404)
    folder = jobs.ROOT / job_id
    if not (folder / "job.json").is_file() or jobs.read(folder / "job.json")["owner"] != session["owner"]:
        abort(404)
    return folder


@app.get("/api/lotes")
def listing():
    with jobs.LOCK:
        data = []
        for folder in jobs.folders():
            row = jobs.snapshot(folder)
            if row.pop("owner") == session["owner"]:
                row.pop("files")
                data.append(row)
    return jsonify(sorted(data, key=lambda row: row["created"], reverse=True))


def validate_archive(path):
    with zipfile.ZipFile(path) as archive:
        entries = archive.infolist()
        media = [e for e in entries if not e.is_dir() and media_parts(e.filename)]
        if len(entries) > 5000 or sum(e.file_size for e in media) > 2*LIMIT:
            raise ValueError("O ZIP ultrapassa o limite de arquivos ou de tamanho descompactado.")
        if any(e.flag_bits & 1 for e in media):
            raise ValueError("Remova a senha do ZIP antes de enviá-lo.")
        return len(media)


@app.post("/api/lotes")
def create():
    if not LIMIT_UPLOAD.acquire(blocking=False):
        return jsonify(error="O servidor está recebendo outros arquivos. Tente novamente em instantes."), 429
    folder = None
    try:
        with jobs.LOCK:
            if sum(jobs.read(p/"job.json")["state"] not in jobs.TERMINAL for p in jobs.folders()) >= 8:
                return jsonify(error="Fila cheia. Aguarde um lote terminar."), 429
        uploads = request.files.getlist("arquivos")
        if not 1 <= len(uploads) <= 100:
            raise ValueError("Selecione de 1 a 100 arquivos.")
        model = request.form.get("modelo", "base")
        if model not in {"tiny","base","small"}:
            raise ValueError("Modelo de transcrição inválido.")
        scripts = request.form.get("roteiro") == "1"
        job_id = uuid.uuid4().hex
        folder = jobs.ROOT / job_id
        folder.mkdir()
        paths, count = [], 0
        for index, upload in enumerate(uploads):
            name = safe_part((upload.filename or "").replace("\\","/").split("/")[-1])
            ext = Path(name).suffix.lower()
            if ext not in ALLOWED or len(name)>180:
                raise ValueError("Arquivo incompatível ou nome muito longo.")
            if ext == ".txt" and not scripts:
                raise ValueError("Ative os roteiros para importar transcrições em TXT.")
            file = Path("entrada") / str(index) / name
            path = folder / file
            path.parent.mkdir(parents=True)
            upload.save(path)
            if not path.stat().st_size:
                raise ValueError(f"Arquivo vazio: {name}")
            if ext == ".txt" and path.stat().st_size > 5*1024**2:
                raise ValueError("Cada TXT pode ter até 5 MB.")
            count += validate_archive(path) if ext == ".zip" else 1
            if count > 100:
                raise ValueError("Cada lote aceita até 100 mídias ou textos, incluindo os ZIPs.")
            paths.append((Path(str(index))/name).as_posix())
        if not count:
            raise ValueError("Nenhuma mídia compatível no ZIP.")
        jobs.write(folder/"job.json", dict(id=job_id, owner=session["owner"], files=paths,
                   label=Path(paths[0]).name, quantity=count, scripts=scripts, model=model,
                   language=None if request.form.get("idioma")=="auto" else "pt", state="fila",
                   created=time.time(), detail="Aguardando processamento", outputs=0))
        folder = None
        jobs.WAKE.set()
        return jsonify(id=job_id),202
    except (ValueError,zipfile.BadZipFile) as exc:
        return jsonify(error=str(exc) if isinstance(exc,ValueError) else "O ZIP está inválido ou incompleto."),400
    finally:
        if folder:
            shutil.rmtree(folder,ignore_errors=True)
        LIMIT_UPLOAD.release()


@app.post("/api/lotes/<job_id>/cancelar")
def cancel(job_id):
    with jobs.LOCK:
        folder = owned(job_id)
        if jobs.read(folder/"job.json")["state"] not in jobs.TERMINAL:
            (folder/"cancelar").touch()
    jobs.WAKE.set()
    return jsonify(ok=True)


@app.get("/lotes/<job_id>/baixar")
def download(job_id):
    with jobs.LOCK:
        folder = owned(job_id)
        if not (folder/"resultado.zip").is_file():
            abort(404)
        return send_file(folder/"resultado.zip", as_attachment=True, download_name=f"textos-{job_id[:8]}.zip")


@app.errorhandler(413)
def too_big(_):
    return jsonify(error=f"O lote excede o limite de {LIMIT//1024**2} MB."),413


if __name__ == "__main__":
    jobs.start()
    serve(app, host=os.getenv("HOST","127.0.0.1"), port=int(os.getenv("PORT","8000")),
          threads=6, max_request_body_size=LIMIT)

