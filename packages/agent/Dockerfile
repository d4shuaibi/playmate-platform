# ---- 构建阶段：安装依赖并编译 Agent 包（构建上下文为仓库根目录）----
# docker build -f packages/agent/Dockerfile -t playmate-agent .
FROM node:20-alpine AS build
WORKDIR /repo

# 仅拷贝依赖清单，最大化利用镜像层缓存
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/agent/package.json packages/agent/package.json

RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
RUN pnpm install --frozen-lockfile --prod=false

# 拷贝源码并构建（TypeScript → dist）
COPY packages/agent packages/agent
RUN pnpm -C packages/agent build

# ---- 运行阶段：BullMQ Worker / 对话服务（第7周部署）----
FROM node:20-alpine
RUN apk add --no-cache ca-certificates tzdata && update-ca-certificates
ENV NODE_ENV=production
ENV TZ=Asia/Shanghai
WORKDIR /app

COPY --from=build /repo/packages/agent/dist ./dist
COPY --from=build /repo/packages/agent/package.json ./package.json
COPY --from=build /repo/node_modules ./node_modules

# 默认启动 Worker（对话 HTTP 服务由 services/api 引用本包提供，不在此镜像重复暴露端口）
# 环境变量通过 --env-file 注入：QWEN_*/DEEPSEEK_*/PGVECTOR_URL/REDIS_URL/LANGFUSE_*/TENCENT_ASR_*
CMD ["node", "dist/jobs/workers.js"]
