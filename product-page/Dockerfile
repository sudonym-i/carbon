# Serves dist/, which `pnpm page:build` writes.
FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY dist /srv
