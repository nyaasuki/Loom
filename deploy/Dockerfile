# Build from the repository root: docker build -f deploy/Dockerfile -t loom .
# LITELLM_VERSION is the release that upstream/ is based on. Change it with scripts/upstream.py sync, not by hand.
ARG LITELLM_VERSION=v1.116.0

FROM node:22-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM ghcr.io/berriai/litellm:${LITELLM_VERSION}
COPY scripts/apply_upstream.py /tmp/apply_upstream.py
RUN --mount=type=bind,source=upstream,target=/src/upstream python /tmp/apply_upstream.py /src/upstream
COPY --chown=65532:0 server/loom_server /app/loom_server
COPY --chown=65532:0 --from=web /src/server/loom_server/static /app/loom_server/static
COPY --chown=65532:0 deploy/proxy.yaml /app/proxy.yaml
ENV LITELLM_WORKER_STARTUP_HOOKS=loom_server.hook:install
CMD ["--config", "/app/proxy.yaml", "--port", "4000"]
