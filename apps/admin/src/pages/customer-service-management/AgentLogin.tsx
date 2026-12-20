import { Checkbox, Form, Input, Typography } from "antd";
import { getAdminAuthSession } from "../../services/auth/session";
import type { CustomerServiceAgent } from "../../services/customer-service/types";

export type LoginFields = { openLogin?: boolean; loginName?: string; resetLogin?: boolean };

export function AgentLogin({
  agent,
  readOnly = false
}: {
  agent?: CustomerServiceAgent;
  readOnly?: boolean;
}) {
  const owner = getAdminAuthSession()?.profile.role === "owner";
  const login = agent?.loginAccount;
  return (
    <section className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <Typography.Title level={5}>后台登录权限</Typography.Title>
      {login ? (
        <>
          <p>
            派单客服 · {login.username} ·{" "}
            {login.status === "disabled"
              ? "后台已停用"
              : login.temporaryPasswordExpiresAt
                ? Date.parse(login.temporaryPasswordExpiresAt) < Date.now()
                  ? "初始密码已过期"
                  : "待首次改密"
                : "已启用"}
          </p>
          {login.status === "disabled" ? (
            <p>恢复登录需由老板在管理员管理中启用该账号。</p>
          ) : owner && !readOnly && !agent?.disabled ? (
            <Form.Item
              name="resetLogin"
              valuePropName="checked"
              extra="保存后原密码和现有登录会话立即失效。"
            >
              <Checkbox>重置密码并生成新的初始密码</Checkbox>
            </Form.Item>
          ) : null}
        </>
      ) : readOnly || !owner || agent?.disabled ? (
        <p>未开通。由老板在客服启用后开通。</p>
      ) : (
        <>
          <Form.Item
            name="openLogin"
            valuePropName="checked"
            extra="仅授予派单客服角色。保存后显示一次初始密码，24 小时内首次登录必须改密。"
          >
            <Checkbox>同时开通后台登录权限</Checkbox>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(a: LoginFields, b: LoginFields) => a.openLogin !== b.openLogin}
          >
            {({ getFieldValue }) =>
              getFieldValue("openLogin") ? (
                <Form.Item
                  name="loginName"
                  label="后台登录名"
                  preserve={false}
                  rules={[
                    { required: true, message: "请输入登录名" },
                    {
                      pattern: /^[a-zA-Z0-9_.-]{3,32}$/,
                      message: "使用 3 至 32 位字母、数字、点、下划线或短横线"
                    }
                  ]}
                >
                  <Input placeholder="例如 kefu01" autoComplete="off" maxLength={32} />
                </Form.Item>
              ) : null
            }
          </Form.Item>
        </>
      )}
    </section>
  );
}
