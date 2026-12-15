# CredSalvador Score Empreendedor: one container serving the built page and the API on $PORT.
#   docker build -t salvador-score salvador/score-empreendedor/
#   docker run -p 8010:8080 -e APP_PASSWORD=... salvador-score
# Stage 1 builds the React frontend; stage 2 is the Node (Fastify) server, which serves that build.
# Debian (glibc) on purpose: better-sqlite3, nodejs-polars and LiteParse (PDFium) ship glibc binaries.

FROM node:24-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM node:24-slim
WORKDIR /app
# Dependencies first, so code changes don't reinstall them. --ignore-scripts: better-sqlite3 ships its binaries
# (prebuilds/), and without it npm would try node-gyp (no compiler or Python in this image).
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev --ignore-scripts --no-audit --no-fund

COPY server/src ./server/src
COPY --from=frontend /build/dist ./frontend/dist

# The image's `node` user is uid 1000, like the Mesa image. data/ holds the SQLite file and the uploads:
# on Cloudflare Containers the disk is wiped whenever the container stops, so submissions don't survive a restart.
RUN mkdir -p /app/data && chown node /app/data
USER node

# Salvador's clock (no DST).
ENV NODE_ENV=production PORT=8080 TZ=America/Bahia \
    FRONTEND_DIST=/app/frontend/dist DB_PATH=/app/data/score_empreendedor.db
EXPOSE 8080
# server.ts trusts the proxy's X-Forwarded-* headers (as the Python server's --proxy-headers did) and listens on 0.0.0.0:$PORT.
CMD ["node", "server/src/server.ts"]
