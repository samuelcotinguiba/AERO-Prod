# Imagem única do Aero (web, API, worker e migrações): os serviços mudam só o comando.
# Construída na própria VM (ARM, Ampere A1) por deploy/app/update.sh.
FROM node:26-bookworm-slim

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    npm_config_update_notifier=false

# Dependências primeiro: só reinstala quando o package-lock muda.
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/ai/package.json packages/ai/
COPY packages/board/package.json packages/board/
COPY packages/connectors/package.json packages/connectors/
COPY packages/crypto/package.json packages/crypto/
COPY packages/db/package.json packages/db/
COPY packages/mcp/package.json packages/mcp/
COPY packages/notify/package.json packages/notify/
COPY packages/permissions/package.json packages/permissions/
RUN npm ci --no-audit --no-fund --ignore-scripts

COPY . .

# O web encaminha /api/* para a API pela rede interna do Docker; o Next grava esse destino no build.
ENV API_URL=http://api:4000
RUN npm run build -w @aero/web

ENV NODE_ENV=production
USER node
