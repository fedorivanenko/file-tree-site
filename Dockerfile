FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN SITE_TARGET=node pnpm build && pnpm install --frozen-lockfile --prod

FROM node:24-slim
WORKDIR /app
RUN mkdir /data && chown node /data
COPY --from=build /app /app
ENV NODE_ENV=production SITE_TARGET=node DATA_DIR=/data
USER node
VOLUME /data
EXPOSE 3000
CMD ["node", "cli/serve.ts"]
