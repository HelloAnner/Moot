FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    ca-certificates \
    curl \
    bash \
    && rm -rf /var/lib/apt/lists/*

ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry ${NPM_REGISTRY} && \
    corepack enable && \
    corepack prepare pnpm@10.28.0 --activate

WORKDIR /app
COPY workspace/eval-runner/package.json ./
COPY workspace/eval-runner/src ./src

ENV EVAL_CACHE_DIR=/var/lib/moot-eval
ENV PNPM_STORE_DIR=/var/lib/moot-eval/pnpm-store
ENV npm_config_registry=${NPM_REGISTRY}

RUN mkdir -p /var/lib/moot-eval/mirrors /var/lib/moot-eval/pnpm-store /var/lib/moot-eval/worktrees

CMD ["node", "src/index.mjs"]
