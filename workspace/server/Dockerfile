FROM node:24-alpine AS builder

WORKDIR /app
ARG NPM_REGISTRY=https://registry.npmmirror.com

COPY workspace/server/package.json workspace/server/package-lock.json ./
RUN npm config set registry ${NPM_REGISTRY} && npm ci

COPY workspace/server/tsconfig.json ./
COPY workspace/server/src ./src
RUN npm run build

FROM node:24-alpine AS runner

WORKDIR /app
ARG NPM_REGISTRY=https://registry.npmmirror.com
ENV NODE_ENV=production
ENV PORT=8000
ENV HOST=0.0.0.0
ENV MOOT_DATA_DIR=/app/data
ENV MOOT_SKILLS_DIR=/app/skills

COPY workspace/server/package.json workspace/server/package-lock.json ./
RUN npm config set registry ${NPM_REGISTRY} && npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY skills ./skills

RUN mkdir -p /app/data

EXPOSE 8000
CMD ["node", "dist/index.js"]
