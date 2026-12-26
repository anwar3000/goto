FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
ARG GIT_SHA=local
ENV GIT_SHA=$GIT_SHA
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production WEB_DIR=/app/web DATA_DIR=/data PORT=4055
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --no-audit --no-fund -w @goto/server && npm cache clean --force
COPY --from=build /src/apps/server/dist apps/server/dist
COPY apps/server/migrations apps/server/migrations
COPY --from=build /src/apps/web/dist web
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4055
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:4055/api/health || exit 1
CMD ["sh", "-c", "APP_VERSION=${APP_VERSION:-$(node -p \"require('./package.json').version\")} exec node apps/server/dist/main.js"]
