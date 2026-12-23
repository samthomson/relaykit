# Static bundle for the blossom-explorer app — built with its default /apps/blossom-explorer/ base: assets stay under the path-routed prefix.
FROM node:22.24.0-alpine AS builder

WORKDIR /build

# The full workspace manifest set, exactly as the relaykit image's builder stage copies it:
# yarn hoists to the same layout as the monorepo, so everything an app resolves locally
# (including peers of its dependencies, satisfied by sibling workspaces) resolves here too.
COPY app/package.json app/yarn.lock ./
COPY app/frontend/package.json ./frontend/
COPY app/backend/package.json ./backend/
COPY app/shared/package.json ./shared/
COPY app/shared/ui/package.json ./shared/ui/
COPY app/apps/relay-explorer/package.json ./apps/relay-explorer/
COPY app/apps/blossom-explorer/package.json ./apps/blossom-explorer/
COPY app/apps/nsite-explorer/package.json ./apps/nsite-explorer/
COPY app/apps/grasp-explorer/package.json ./apps/grasp-explorer/
COPY app/apps/hello-world/package.json ./apps/hello-world/
COPY app/apps/notif-hub/package.json ./apps/notif-hub/
RUN yarn install --frozen-lockfile --network-timeout 600000

COPY app/shared ./shared
COPY app/apps/blossom-explorer ./apps/blossom-explorer
RUN cd apps/blossom-explorer && yarn build

FROM nginx:1.31.11-alpine

COPY --from=builder /build/apps/blossom-explorer/dist /usr/share/nginx/html
COPY app/apps/static-app.nginx.conf /etc/nginx/conf.d/default.conf
