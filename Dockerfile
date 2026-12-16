# Friyay server. Uses Node's built-in SQLite (node:sqlite), so there are no native modules to compile.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Desktop-only tooling (electron, electron-builder) is a devDependency and is skipped.
RUN npm ci --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production PORT=3023 DB_PATH=/data/friday.db UPLOAD_DIR=/data/uploads OUTBOX_DIR=/data/outbox
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json server.js CHANGELOG.md ./
COPY server ./server
COPY public ./public
COPY mcp ./mcp
COPY deploy ./deploy
COPY plugins/python ./plugins/python
COPY .claude/skills ./.claude/skills
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 3023
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3023/api/health || exit 1
CMD ["node", "server.js"]
