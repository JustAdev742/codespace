# REVERSE-HEIST: one container serves the game and runs the multiplayer server.
#   docker build -t reverse-heist .
#   docker run -p 8787:8787 -v heist-data:/data reverse-heist

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The server is bundled into one file with its only dependency (ws), so the
# runtime image needs no node_modules at all.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    HEIST_STATIC=/app/dist/client \
    HEIST_DATA=/data
COPY --from=build /app/dist ./dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["node", "dist/server/main.js"]
