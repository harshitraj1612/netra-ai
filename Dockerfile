FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9 --activate
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
FROM nginx:alpine
COPY --from=build /app/out /usr/share/nginx/html
ENV NETRA_LIVE_UPSTREAM=backend:8000 NETRA_FLEET_UPSTREAM=backend:8000
COPY nginx.conf /etc/nginx/templates/default.conf.template
