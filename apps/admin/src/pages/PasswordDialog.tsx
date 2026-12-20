import { useState } from "react";
import { Form, Input, Modal, message } from "antd";
import { buildPasswordProof, sha256Hex } from "../services/auth/crypto";
import { requestAdminChallenge, requestAdminLogin } from "../services/auth/api";
import { setAdminAuthSession } from "../services/auth/session";
import type { AdminAuthProfile } from "../services/auth/types";

type Props = {
  username: string;
  initial?: string;
  remember: boolean;
  onCancel: () => void;
  onSuccess: (profile: AdminAuthProfile) => void;
};
export function PasswordDialog({ username, initial, remember, onCancel, onSuccess }: Props) {
  const [form] = Form.useForm<{ old: string; next: string; confirm: string }>();
  const [saving, setSaving] = useState(false);
  const save = async ({ old, next }: { old: string; next: string }) => {
    if (saving) return;
    const current = initial ?? old;
    if (current === next) {
      message.error("新密码不能与原密码相同");
      return;
    }
    setSaving(true);
    try {
      const challenge = await requestAdminChallenge(username);
      const data = await requestAdminLogin({
        username,
        challengeId: challenge.challengeId,
        proof: buildPasswordProof(current, challenge.nonce),
        newPasswordHash: sha256Hex(next)
      });
      if (!data.passwordChanged) throw new Error("后台接口尚未更新，密码未修改");
      setAdminAuthSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresAt: Date.now() + data.expiresIn * 1000,
        remember,
        profile: data.profile
      });
      message.success("密码已更新，其他设备需要重新登录");
      onSuccess(data.profile);
    } catch (e) {
      message.error(e instanceof Error ? e.message : "改密失败，请重试");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      title={initial ? "首次登录，请设置个人密码" : "修改密码"}
      maskClosable={false}
      closable={!saving}
      cancelButtonProps={{ disabled: saving }}
      keyboard={!saving}
      confirmLoading={saving}
      onCancel={onCancel}
      onOk={() => form.submit()}
      okText={initial ? "保存并登录" : "保存新密码"}
      cancelText="取消"
    >
      <p className="mb-4 text-slate-500">登录名 {username}</p>
      <Form form={form} layout="vertical" onFinish={(values) => void save(values)}>
        {!initial && (
          <Form.Item
            name="old"
            label="当前密码"
            rules={[{ required: true, message: "请输入当前密码" }]}
          >
            <Input.Password autoComplete="current-password" />
          </Form.Item>
        )}
        <Form.Item
          name="next"
          label="新密码"
          rules={[
            {
              required: true,
              whitespace: true,
              min: 12,
              max: 128,
              message: "请输入 12 至 128 位新密码"
            }
          ]}
        >
          <Input.Password
            autoComplete="new-password"
            placeholder="至少 12 位，请勿与其他账号共用"
          />
        </Form.Item>
        <Form.Item
          name="confirm"
          label="再次输入新密码"
          dependencies={["next"]}
          rules={[
            { required: true, message: "请确认新密码" },
            ({ getFieldValue }) => ({
              validator: (_, value) =>
                value === getFieldValue("next")
                  ? Promise.resolve()
                  : Promise.reject(new Error("两次密码不一致"))
            })
          ]}
        >
          <Input.Password autoComplete="new-password" onPressEnter={() => form.submit()} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
