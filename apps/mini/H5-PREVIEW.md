# 澜动电竞club · 服务号 H5 配置与验收

服务号 AppID 为 `wxb305607ad977cac4`，原始 ID 为 `gh_627af0afbcd8`。服务号首次登录建立独立账号，不合并旧小程序订单、余额和打手身份。原打手需在服务号重新入驻，由后台审核、授权商品。

## 先开登录，保持收款关闭

1. 在微信公众平台确认服务号认证状态、网页授权、自定义菜单跳转网页和模板消息权限。若提示链接不属于本公众号，先核对认证和菜单外链权限。仅注册、填写 AppID 或绑定域名不能保证外链发布成功。
2. 选择微信可接受的 HTTPS 域名。以下用 h5.landongdj.cn 举例，需先完成备案、解析、证书和云托管绑定。若使用下方云域名，先确认平台允许配置它，再把各处域名统一。服务号网页授权域名填主机名，例如 `h5.landongdj.cn`，不含协议和路径。业务域名按平台提示填写。当前支付直接调用微信内置桥，无需自行引入网页 JS-SDK。
3. 如微信要求文件验证，把原始 MP*verify*\*.txt 放进 apps/mini/verification/，随 H5 发布。检查 https://h5.landongdj.cn/文件名 返回原文，再点验证。切勿放入任何证书私钥。
4. 以下变量仅配置在腾讯云 **api** 服务。AppSecret 由管理员在微信后台获取，使用云端密钥配置，不写入 Git、网页或聊天。H5_PUBLIC_ORIGIN 填用户打开的页面源地址，不带路径、参数、#，授权回跳到根目录。

```dotenv
WECHAT_OA_APPID=wxb305607ad977cac4
WECHAT_OA_SECRET=替换为服务号AppSecret
H5_PUBLIC_ORIGIN=https://h5.landongdj.cn
WECHAT_OA_PAY_ENABLED=false
WECHAT_PAY_DEV_SIMULATE=false
```

5. 发布前先在隔离 MySQL 检查 schema 差异，备份生产库。仓库 API 容器启动时执行 prisma db push，新增 OfficialIdentity、WebLoginState、BizOrder.payAppId 及 OpsEvent 推送字段与索引。先更新 API，再更新 h5 服务。H5 构建上下文为仓库根目录，文件 Dockerfile.h5，端口 80。infra/nginx/nginx-h5.conf 只转发指定业务路径到原腾讯云 API，换 API 时同步更新代理及 Host。旧版只读代理无法登录。
6. 打开 H5 域名下的 /api/auth/official/config 核对 login=true、pay=false、origin 匹配。这只检查本地配置。再用微信真机从菜单进入，登录后应返回原页，刷新仍登录。检查切换身份、上传、退出和重新登录。关闭收款时应可浏览，提交时不创建订单。登录、消息和支付分别验收。

## 可复制的菜单

以下链接使用现有云域名，待新版部署且域名获准后再发布。若用自有域名，统一替换 https://h5-368798-12-1425509748.sh.run.tcloudbase.com 为实际 H5 源地址，保留 /#/ 后的路由。每项选择「跳转网页」。

| 一级菜单 | 二级菜单 | 链接                                                                                 |
| -------- | -------- | ------------------------------------------------------------------------------------ |
| 找陪玩   | 服务大厅 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/home-user/index        |
| 找陪玩   | 挑选打手 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/workers/index          |
| 找陪玩   | 下单必看 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/guide/index            |
| 我的     | 我的订单 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/orders/index           |
| 我的     | 个人中心 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/me/index               |
| 我的     | 消息中心 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/inbox/index            |
| 联系澜动 | 联系客服 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/customer-service/index |
| 联系澜动 | 打手入驻 | https://h5-368798-12-1425509748.sh.run.tcloudbase.com/#/pages/worker-join/index      |

## 关注自动回复（收款关闭期间）

欢迎来到澜动电竞club！🎮
想找三角洲行动队友？点「找陪玩」查看端游、手游服务和打手资料。目前线上下单暂未开放。
已有订单请点「我的 → 我的订单」。需要帮助或想加入我们，点「联系澜动」。
请勿私下转账，也不要向任何人提供密码或验证码。

## 服务号模板通知

在服务号模板库选择订单状态和新派单模板，核对行业、用途、字段类型及编号。配置 API 固定出口公网 IP 到公众号 IP 白名单。以下两个 ID 使用各自服务号模板，不能沿用小程序订阅消息 ID。字段仅为示例，按微信显示的 {{字段.DATA}} 取字段名，值为单行 JSON。

```dotenv
WECHAT_OA_ORDER_TEMPLATE_ID=替换为订单模板ID
WECHAT_OA_ORDER_TEMPLATE_FIELDS={"character_string1":"orderNo","thing2":"title","amount3":"amount","thing4":"status","time5":"time"}
WECHAT_OA_WORKER_TEMPLATE_ID=替换为派单模板ID
WECHAT_OA_WORKER_TEMPLATE_FIELDS={"time4":"time","character_string5":"orderNo","thing1":"title","amount2":"amount","thing6":"status"}
```

支持 orderNo 订单号、title 商品名、amount 订单金额、status 事件状态、time 事件北京时间、orderType 服务类型。未配置时不入队。生产环境 NODE_ENV=production 需保证 API 至少一个实例持续运行且空闲时有 CPU。配置后重启，用已关注且通过网页授权的账号验证新事件。核对 OpsEvent.pushState 和 pushResult，sent 仅表示接口受理。超一小时或已转派的旧派单会跳过。通知失败不改变订单状态。

## 最后开通收款

- 先向微信支付说明真人游戏陪玩、派单履约、平台收费和打手结算模式，取得适用商户类型、类目及收款方式的明确确认。不得通过服务号绕过小程序审核。未确认前保持 false。
- 微信内网页使用 JSAPI。在商户平台关联服务号 AppID，完成公众平台确认。支付授权目录示例为 `https://h5.landongdj.cn/`，保留末尾斜杠，不含 #。不要把原小程序 WECHAT_PAY_APP_ID 或 WECHAT_MINI_APPID 改成服务号 ID。
- 核对 WECHAT_PAY_MCH_ID、WECHAT_PAY_MERCHANT_CERT_SERIAL、WECHAT_PAY_PRIVATE_KEY 或 WECHAT_PAY_PRIVATE_KEY_PATH、WECHAT_PAY_API_V3_KEY、WECHAT_PAY_PUBLIC_KEY_ID、WECHAT_PAY_PUBLIC_KEY_PEM 或 WECHAT_PAY_PUBLIC_KEY_PATH。上线前协调轮换曾明文分享的 API v3 密钥并同步所有回调服务。
- WECHAT_PAY_NOTIFY_URL 使用可公网访问且符合商户要求的 HTTPS API 域名，路径 /api/wechat-pay/notify，直接到 API。确认商户关联、证书、回调和业务准入后，另行授权开启 WECHAT_OA_PAY_ENABLED=true，重启 API。受控验证支付、取消、重复通知、到账、原路退款及对账后再开放。异常先关闭开关，保留回调及退款配置处理在途订单。
- [微信支付接入准备](https://pay.wechatpay.cn/doc/v3/merchant/4015423216) · [JSAPI 开发指引](https://pay.wechatpay.cn/doc/v3/merchant/4012791870)

## 本机回归

```sh
pnpm -C services/api prisma:generate
pnpm -C services/api build
pnpm -C services/api lint
pnpm -C services/api exec node --test scripts/official.test.cjs scripts/refund-error.test.cjs
pnpm -C apps/mini check
pnpm -C apps/mini build:h5
pnpm -C apps/mini test:h5
pnpm -C apps/mini preview:h5
```

浏览器测试使用 4191 端口和隔离接口，Windows 默认使用 Edge。后端测试替换微信网络和数据库，使用临时测试密钥。http://127.0.0.1:4173/ 仅供只读预览，公开内容取自现有 API，勿输入真实凭据或证件。上述测试不覆盖线上域名、真实微信授权、消息送达和资金变动。
