FROM node:20-alpine AS build
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY services/api/package.json services/api/package.json

COPY packages/agent/package.json packages/agent/package.json
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
RUN pnpm install --frozen-lockfile --prod=false

COPY services/api/prisma/schema.prisma services/api/prisma/schema.prisma
RUN pnpm -C services/api install --frozen-lockfile --prod=false
# Keep generated engines cached across source-only changes. Retry interrupted downloads.
RUN attempt=1; until pnpm -C services/api prisma:generate; do \
      rc=$?; if [ "$attempt" -ge 4 ]; then exit "$rc"; fi; \
      delay=$((5 * attempt)); \
      echo "Prisma generation failed (attempt $attempt/4, exit $rc), retrying in ${delay}s" >&2; \
      sleep "$delay"; attempt=$((attempt + 1)); \
    done

COPY services/api services/api
COPY packages/agent/src packages/agent/src
COPY packages/agent/tsconfig.server.json packages/agent/build-server.cjs packages/agent/
RUN pnpm -C services/api build

RUN pnpm --filter @playmate/api deploy --prod --legacy /out
RUN mkdir -p /out/node_modules && cp -R /repo/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma /out/node_modules/.prisma

FROM node:20-alpine
RUN apk add --no-cache ca-certificates tzdata && update-ca-certificates
WORKDIR /app
# 容器固定使用北京时间，保证日志与本地时间方法（如 Date.getHours）对齐到 UTC+8。
ENV NODE_ENV=production
ENV TZ=Asia/Shanghai

COPY --from=build /out/ ./
COPY --from=build /repo/services/api/dist ./dist

# 导入命令只供运维单独执行，不在 API 启动时写库或调用计费模型。
COPY packages/agent/knowledge/landong.json ./knowledge/landong.json
RUN node -e "require('@playmate/agent/server')" && test -f node_modules/@playmate/agent/dist-server/rag/ingest.js
EXPOSE 3000
CMD ["sh", "-c", "node_modules/.bin/prisma db push --skip-generate && exec node dist/main.js"]
