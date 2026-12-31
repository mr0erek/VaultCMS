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
RUN npm prune --omit=dev --ignore-scripts --workspace=@vaultcms/api --include-workspace-root

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /srv/apps
COPY --from=build /src/apps/node_modules/ node_modules/
COPY --from=build /src/apps/api/dist/ api/dist/
COPY --from=build /src/apps/web/dist/ web/dist/
COPY apps/package.json apps/release-manifest.mjs apps/vault-paths.mjs apps/reader-tags.mjs ./
COPY apps/api/package.json apps/api/login.html api/
COPY LICENSE NOTICE.md /srv/
RUN install -d -m 0700 -o node -g node /var/lib/vaultcms/media
USER node
EXPOSE 3001
CMD ["node","api/dist/server.js"]
