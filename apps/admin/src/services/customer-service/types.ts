export type CustomerServiceAgent = {
  loginAccount?: {
    username: string;
    status: "active" | "disabled";
    temporaryPasswordExpiresAt: string | null;
  } | null;
  initialPassword?: string;
  id: string;
  nickname: string;
  wechatId: string;
  disabled: boolean;
  avatarUrl: string;
  wechatQrUrl: string;
  createdAt: string;
};
