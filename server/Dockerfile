# EHR API (spec 1.7: Node.js + Express).
# Base: the official PostgreSQL 16 image, so pg_dump always matches the database server (F-079 backups),
# with Node.js copied in from the official Node image. Build and runtime share this base, so native modules match.
FROM node:22-alpine AS node

FROM postgres:16-alpine AS base
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN node --version && pg_dump --version

# bcrypt ships a prebuilt musl binary, so no compiler toolchain is needed.
FROM base AS build
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM base
# Runtime has no npm and no gosu (unused here); OS packages are upgraded to pick up security fixes.
RUN apk upgrade --no-cache && rm -f /usr/local/bin/gosu && addgroup -S ehr && adduser -S ehr -G ehr
WORKDIR /app
ENV NODE_ENV=production PORT=4000 UPLOAD_DIR=/data/uploads BACKUP_DIR=/data/backups
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
RUN mkdir -p /data/uploads /data/backups && chown -R ehr:ehr /data
USER ehr
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=3 CMD wget -qO- http://127.0.0.1:4000/api/health || exit 1
# Signal handling and zombie reaping come from `init: true` in docker-compose.yml (Docker's built-in tini).
ENTRYPOINT []
CMD ["node", "dist/index.js"]
