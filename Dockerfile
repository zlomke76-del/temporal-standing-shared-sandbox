FROM node:22-bookworm-slim AS operator
RUN apt-get update && apt-get install -y --no-install-recommends python3 git ca-certificates procps && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . /app
CMD ["sleep", "infinity"]
FROM python:3.12-slim AS reader
WORKDIR /app
COPY serve.py /app/serve.py
USER 65532:65532
CMD ["python", "-B", "/app/serve.py"]
