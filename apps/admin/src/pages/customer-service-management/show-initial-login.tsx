import { Alert, Modal, Typography } from "antd";
import type { CustomerServiceAgent } from "../../services/customer-service/types";
export function showInitialLogin(result: CustomerServiceAgent) {
  if (!result.loginAccount || !result.initialPassword) {
    Modal.warning({
      title: "客服资料已保存，未收到初始密码",
      content: "请检查后台账号状态及接口版本，必要时重置密码。"
    });
    return;
  }
  const username = result.loginAccount.username;
  const password = result.initialPassword;
  const address = new URL("/login", window.location.origin).href;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  Modal.info({
    title: "派单客服账号已就绪",
    width: 480,
    maskClosable: false,
    keyboard: false,
    okText: "已保存，关闭",
    content: (
      <div className="mt-4">
        {local ? (
          <p>当前为本地后台，请另行提供正式后台地址。</p>
        ) : (
          <Typography.Paragraph copyable={{ text: address }}>
            登录地址 {address}
          </Typography.Paragraph>
        )}
        <Typography.Paragraph copyable={{ text: username }}>登录名 {username}</Typography.Paragraph>
        <Typography.Paragraph copyable={{ text: password }}>
          初始密码 <code>{password}</code>
        </Typography.Paragraph>
        <Alert
          type="warning"
          showIcon
          message="密码仅显示一次，请私下交给本人。"
          description="24 小时内登录并设置新密码。关闭后不能查看原密码，遗失请在编辑客服时重置。"
        />
      </div>
    )
  });
}
