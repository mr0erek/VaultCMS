FROM node:24-bookworm-slim AS build
WORKDIR /src/apps
COPY apps/package*.json ./
COPY apps/api/package.json api/
COPY apps/web/package.json web/
RUN npm ci --ignore-scripts
COPY apps/ ./
COPY dist/ /src/dist/
COPY scripts/ /src/scripts/
COPY studio/reader-files.json /src/studio/
RUN npm run build

FROM node:24-bookworm-slim AS dependencies
WORKDIR /srv/apps
COPY apps/package*.json ./
COPY apps/api/package.json api/
RUN npm ci --ignore-scripts --omit=dev --workspace=@vaultcms/api --include-workspace-root

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /srv/apps
COPY --from=dependencies /srv/apps/ ./
COPY --from=build /src/apps/api/dist/ api/dist/
COPY --from=build /src/apps/web/dist/ web/dist/
COPY apps/release-manifest.mjs apps/vault-paths.mjs apps/reader-tags.mjs ./
COPY apps/api/login.html apps/api/setup.html api/
COPY LICENSE NOTICE.md /srv/
RUN install -d -m 0700 -o node -g node /var/lib/vaultcms/media
USER node
RUN node --input-type=module -e "await import('./api/dist/runtime.js')"
EXPOSE 3001
CMD ["node","api/dist/server.js"]
