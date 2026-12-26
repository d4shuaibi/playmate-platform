# 澜动电竞 H5 预览

在仓库根目录安装锁定依赖后运行下列命令。

```sh
pnpm -C apps/mini build:h5
pnpm -C apps/mini preview:h5
```

打开 http://127.0.0.1:4173/ 。使用浏览器手机模式预览。页面采用 hash 路由，例如 /#/pages/category/index 。预览只转发 GET，移除 Cookie 和 Authorization。商品、公告、客服等公开信息来自现有腾讯云 API。请勿在预览环境使用真实凭证或个人证件。

仅开发调试使用 `pnpm -C apps/mini dev:h5`，开发代理直连现有 API。服务号授权登录、消息和真实支付均未启用。打手端、个人资料和上传通过隔离测试验证，不提供模拟登录入口。

## 回归

```sh
pnpm -C apps/mini check
pnpm -C apps/mini test:h5
pnpm -C apps/mini build:weapp
```

浏览器测试依赖构建好的 dist-h5，在 4191 端口独立启动，拦截接口并使用本地样例。Windows 默认使用 Edge。其他平台可运行 `pnpm -C apps/mini exec playwright install chromium`。微信开发者工具仍使用原来的 dist 目录。

## 云托管预览

使用独立服务 h5-preview，构建上下文为仓库根目录，Dockerfile 名称为 Dockerfile.h5，端口 80。由 infra/nginx/nginx-h5.conf 提供静态文件和只读反向代理。无需填写微信或支付密钥。保留原有 web、api 服务及域名。容器启动后验证首页、商品详情刷新、分类和只读限制。当前配置仅供预览。
