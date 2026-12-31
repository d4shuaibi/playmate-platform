import { AgentChat } from "./AgentChat";
import { View, Text, Image } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useCallback, useEffect, useState } from "react";
import "./index.scss";
import {
  fetchMiniCustomerServiceAgents,
  type MiniCustomerServiceAgent
} from "../../services/customer-service";
import { avatarDisplaySrc } from "../../services/mini-me";
import {
  albumSaveErrorMessage,
  isAlbumPermissionError,
  saveImageToAlbum
} from "../../utils/save-image";

import serviceIcon from "../../assets/font/ui-service.svg";

export default function CustomerServicePage() {
  const [human, setHuman] = useState(false);
  const back = () =>
    Taro.getCurrentPages().length > 1
      ? Taro.navigateBack()
      : Taro.switchTab({ url: "/pages/home-user/index" });

  return (
    <View className="lc-chat">
      <View className="lc-header">
        <View className="lc-back" aria-label="返回" onClick={() => void back()}>
          <View />
        </View>
        <Text>澜动客服</Text>
        <View className="lc-human" onClick={() => setHuman(true)}>
          <Image src={serviceIcon} />
          人工客服
        </View>
      </View>
      <AgentChat onHuman={() => setHuman(true)} />
      {human && <HumanSheet close={() => setHuman(false)} />}
    </View>
  );
}

// 打开时再取最新客服状态，关闭弹层不会卸载聊天记录。
function HumanSheet({ close }: { close: () => void }) {
  const [agents, setAgents] = useState<MiniCustomerServiceAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeAgentIndex, setActiveAgentIndex] = useState(0);

  useEffect(() => {
    void (async () => {
      try {
        setLoading(true);
        const items = await fetchMiniCustomerServiceAgents();
        setAgents(items);
      } catch (error: unknown) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载失败",
          icon: "none"
        });
        setAgents([]);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const activeAgent = agents[activeAgentIndex] ?? agents[0];

  const handleSaveQrCode = useCallback(async () => {
    const qrUrl = activeAgent?.wechatQrUrl?.trim();
    if (!qrUrl) {
      void Taro.showToast({ title: "暂无二维码", icon: "none" });
      return;
    }

    try {
      if (process.env.TARO_ENV === "h5") return void Taro.previewImage({ urls: [qrUrl] });
      await saveImageToAlbum(qrUrl);
      void Taro.showToast({ title: "已保存到相册", icon: "success" });
    } catch (error: unknown) {
      if (!isAlbumPermissionError(error)) {
        void Taro.showToast({
          title: albumSaveErrorMessage(error, "保存失败"),
          icon: "none"
        });
        return;
      }

      const modal = await Taro.showModal({
        title: "需要相册权限",
        content: "保存二维码需授权「保存到相册」。请在设置中开启后重试。",
        confirmText: "去设置"
      });
      if (modal.confirm) {
        await Taro.openSetting();
      }
    }
  }, [activeAgent]);

  const handleCopyWechatId = useCallback(async () => {
    const wid = activeAgent?.wechatId?.trim();
    if (!wid) {
      void Taro.showToast({ title: "暂无微信号", icon: "none" });
      return;
    }
    try {
      await Taro.setClipboardData({ data: wid });
      void Taro.showToast({ title: "微信号已复制", icon: "success" });
    } catch {
      void Taro.showToast({ title: "复制失败", icon: "none" });
    }
  }, [activeAgent]);

  return (
    <View className="lc-mask" onClick={close}>
      <View className="lc-sheet" onClick={(e) => e.stopPropagation()}>
        <View className="lc-row">
          联系人工客服
          <Text className="lc-close" onClick={close}>
            关闭
          </Text>
        </View>
        {loading ? (
          "正在获取客服信息…"
        ) : !activeAgent ? (
          "暂无可用客服，请稍后再试"
        ) : (
          <>
            <View className="lc-profile">
              {activeAgent.avatarUrl && (
                <Image src={avatarDisplaySrc(activeAgent.avatarUrl)} mode="aspectFill" />
              )}
              <Text>
                {activeAgent.nickname} · {activeAgent.presenceLabel}
              </Text>
            </View>
            {agents.length > 1 && (
              <View
                className="lc-link"
                onClick={() => setActiveAgentIndex((activeAgentIndex + 1) % agents.length)}
              >
                换一位客服
              </View>
            )}
            {activeAgent.wechatQrUrl && (
              <View onClick={() => void handleSaveQrCode()}>
                <Image
                  className="lc-qr"
                  mode="aspectFit"
                  src={avatarDisplaySrc(activeAgent.wechatQrUrl)}
                  showMenuByLongpress
                />
                <View>
                  {process.env.TARO_ENV === "h5" ? "点击放大，长按保存二维码" : "点击保存二维码"}
                </View>
              </View>
            )}
            {activeAgent.wechatId && (
              <View className="lc-copy" onClick={() => void handleCopyWechatId()}>
                微信号 {activeAgent.wechatId} 复制
              </View>
            )}
          </>
        )}
      </View>
    </View>
  );
}
