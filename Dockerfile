FROM node:24-bookworm-slim AS dependencies
WORKDIR /srv/eventarc
RUN npm install -g pnpm@11.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps apps
COPY packages packages
RUN pnpm install --frozen-lockfile

FROM dependencies AS web-build
RUN pnpm build:web

FROM caddy:2-alpine AS web
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /srv/eventarc/apps/web/dist /srv/web

FROM dependencies AS server
ENV NODE_ENV=production API_BIND=0.0.0.0
USER node
CMD ["node","--import","tsx","apps/api/src/main.ts"]
