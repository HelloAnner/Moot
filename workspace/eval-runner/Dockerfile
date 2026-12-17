FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN sed -i 's|http://deb.debian.org|http://mirrors.aliyun.com|g; s|http://security.debian.org|http://mirrors.aliyun.com|g' /etc/apt/sources.list.d/debian.sources 2>/dev/null || true && \
    apt-get update && apt-get install -y --no-install-recommends \
    git \
    ca-certificates \
    curl \
    bash \
    && rm -rf /var/lib/apt/lists/*

ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry ${NPM_REGISTRY} && \
    npm install -g pnpm@10.28.0 --registry=${NPM_REGISTRY}

WORKDIR /app
COPY workspace/eval-runner/package.json ./
COPY workspace/eval-runner/src ./src

ENV EVAL_CACHE_DIR=/var/lib/moot-eval
ENV PNPM_STORE_DIR=/var/lib/moot-eval/pnpm-store
ENV npm_config_registry=${NPM_REGISTRY}

RUN mkdir -p /var/lib/moot-eval/mirrors /var/lib/moot-eval/pnpm-store /var/lib/moot-eval/worktrees

CMD ["node", "src/index.mjs"]
