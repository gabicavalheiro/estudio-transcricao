FROM node:24-bookworm-slim AS node_worker
WORKDIR /service
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM python:3.12-slim-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake ninja-build git && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY requirements.txt .
ENV CMAKE_BUILD_PARALLEL_LEVEL=2 CMAKE_ARGS="-DGGML_NATIVE=OFF -DGGML_AVX=OFF -DGGML_AVX2=OFF -DGGML_FMA=OFF -DGGML_F16C=OFF -DGGML_BMI2=OFF -DGGML_SSE42=OFF -DGGML_LLAMAFILE=OFF"
RUN pip wheel --no-cache-dir -r requirements.txt -w /wheels

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 libstdc++6 && rm -rf /var/lib/apt/lists/* && useradd --create-home --uid 10001 app
COPY --from=build /wheels /wheels
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-index --find-links=/wheels -r /tmp/requirements.txt && rm -rf /wheels
WORKDIR /app
COPY --from=node_worker /usr/local/bin/node /usr/local/bin/node
COPY --from=node_worker /service/node_modules ./node_modules
COPY --chown=app:app cloud/ cloud/
COPY --chown=app:app *.py ./
COPY --chown=app:app revisados/ revisados/
COPY --chown=app:app templates/ templates/
COPY --chown=app:app static/ static/
RUN mkdir -p /data/modelos && chown -R app:app /data
ENV HOST=0.0.0.0 PORT=8000 DATA_DIR=/data HF_HOME=/data/modelos PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER app
EXPOSE 8000
CMD ["python", "server.py"]
