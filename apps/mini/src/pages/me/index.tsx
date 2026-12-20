import { View, Text, ScrollView, Image, Button, Form, Input } from "@tarojs/components";
import type { BaseEventOrig } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useCallback, useState } from "react";
import "./index.scss";
import { BottomBar } from "../../components/bottom-bar/BottomBar";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import { openAppPage } from "../../utils/tab-nav";
import { useTabBarSync } from "../../hooks/useTabBarSync";
import {
  avatarDisplaySrc,
  fetchMiniMe,
  fetchWorkerJoinProgress,
  logoutMiniUser,
  peekMiniMe,
  updateMiniProfile,
  uploadAvatar,
  type MiniMePayload
} from "../../services";
import { getRole, setRole } from "../../utils/role";
import { getToken } from "../../utils/session";
import { LoginModal } from "../../components/login-modal/LoginModal";
import { unreadRefunds } from "../../services/refund-inbox";
import type { MiniOrderTabCounts } from "../../services/orders";

type MenuItem = {
  key: string;
  iconSrc: string;
  label: string;
};

import pendingPayIcon from "../../assets/font/待付款.svg";
import pendingTakeIcon from "../../assets/font/待接单.svg";
import servingIcon from "../../assets/font/服务中.svg";
import doneIcon from "../../assets/font/待结单.svg";
import refundIcon from "../../assets/font/退款售后.svg";

import joinIcon from "../../assets/font/入驻.svg";

/** 订单快捷入口：展示 Tab 数量键与后端 MiniOrderTabCounts 对齐 */
const ORDER_STATE_DEFS: Array<{
  key: string;
  countKey: keyof MiniOrderTabCounts;
  label: string;
  iconSrc: string;
}> = [
  { key: "pendingPay", countKey: "pendingPay", label: "待付款", iconSrc: pendingPayIcon },
  { key: "pendingTake", countKey: "pendingTake", label: "待接单", iconSrc: pendingTakeIcon },
  { key: "serving", countKey: "serving", label: "服务中", iconSrc: servingIcon },
  { key: "pendingDone", countKey: "pendingDone", label: "待结单", iconSrc: doneIcon },
  { key: "refundAfterSale", countKey: "refundAfterSale", label: "退款/售后", iconSrc: refundIcon }
];

/** 菜单仍为本地静态配置（运营配置可后置接入） */
const STATIC_MENUS: MenuItem[] = [{ key: "join", iconSrc: joinIcon, label: "打手入驻" }];

/**
 * 余额展示（元）
 */
const formatBalanceText = (amount: number): string =>
  `¥${amount.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const MePage = () => {
  useTabBarSync();
  const [role, setCurrentRole] = useState(() => getRole());
  const [loggedIn, setLoggedIn] = useState(() => Boolean(getToken()));
  const [loginOpen, setLoginOpen] = useState(false);
  const [meData, setMeData] = useState<MiniMePayload | null>(() =>
    getToken() ? peekMiniMe() : null
  );
  const [editingNickname, setEditingNickname] = useState(false);
  const [savingNickname, setSavingNickname] = useState(false);

  const [refundBadge, setRefundBadge] = useState<{ userId: string; count: number } | null>(null);
  const loadMe = useCallback(async () => {
    if (!getToken()) {
      setMeData(null);
      return;
    }
    try {
      const data = await fetchMiniMe();
      setMeData(data);
      const total = data.orderCounts.refundAfterSale;
      const count = await unreadRefunds(data.userId, total).catch(() => total);
      setRefundBadge({ userId: data.userId, count });
    } catch {
      setMeData((prev) => prev);
    }
  }, []);

  useDidShow(() => {
    const nextLoggedIn = Boolean(getToken());
    const nextRole = getRole();
    setLoggedIn((prev) => (prev === nextLoggedIn ? prev : nextLoggedIn));
    setCurrentRole((prev) => (prev === nextRole ? prev : nextRole));
    if (nextLoggedIn) void loadMe();
    else setMeData(null);
  });

  const handleLogout = () => {
    setEditingNickname(false);
    logoutMiniUser();
    setLoggedIn(false);
    setCurrentRole("user");
    setMeData(null);
    void Taro.showToast({ title: "已退出登录", icon: "none" });
  };

  const handleSwitchToUser = () => {
    setRole("user");
    setCurrentRole("user");
    void openAppPage("/pages/home-user/index");
  };

  const handleSwitchToWorker = () => {
    if (!getToken()) {
      setLoginOpen(true);
      return;
    }
    void (async () => {
      try {
        const progress = await fetchWorkerJoinProgress();
        if (progress?.status === "approved") {
          setRole("worker");
          setCurrentRole("worker");
          void Taro.reLaunch({ url: "/pages/home-worker/index" });
          return;
        }
        if (!progress || progress.status === "rejected") {
          const res = await Taro.showModal({
            title: "尚未获得打手权限",
            content:
              progress?.status === "rejected"
                ? "入驻申请已被拒绝，可重新提交申请。"
                : "您还不是打手，请先完成入驻申请。",
            confirmText: "去申请",
            cancelText: "取消"
          });
          if (res.confirm) {
            void Taro.navigateTo({ url: "/pages/worker-join/index" });
          }
          return;
        }
        void Taro.showToast({
          title: "入驻申请审核中，请耐心等待",
          icon: "none"
        });
      } catch (error) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "检查权限失败",
          icon: "none"
        });
      }
    })();
  };

  const handleOpenOrders = (tab = "all") => {
    if (!loggedIn) {
      setLoginOpen(true);
      return;
    }
    void openAppPage("/pages/orders/index?tab=" + tab);
  };

  const handleOpenCustomerService = () => {
    void Taro.navigateTo({
      url: `/pages/customer-service/index?from=me&role=${encodeURIComponent(role)}`
    });
  };

  const handleOpenWorkerJoin = () => {
    if (!getToken()) {
      void Taro.showToast({ title: "请先登录", icon: "none" });
      return;
    }
    void (async () => {
      try {
        const progress = await fetchWorkerJoinProgress();
        if (!progress) {
          void Taro.navigateTo({ url: "/pages/worker-join/index" });
          return;
        }
        void Taro.navigateTo({
          url: `/pages/worker-join-progress/index?status=${encodeURIComponent(progress.status)}&ref=${encodeURIComponent(progress.refNo)}`
        });
      } catch (error) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "打开入驻失败",
          icon: "none"
        });
      }
    })();
  };

  const handleMenuClick = (menu: MenuItem) => {
    if (menu.key === "join") {
      handleOpenWorkerJoin();
      return;
    }
  };

  const handleChooseAvatar = (e: BaseEventOrig<{ avatarUrl?: string }>) => {
    const tempPath = e.detail?.avatarUrl;
    if (!tempPath) return;
    void (async () => {
      try {
        void Taro.showLoading({ title: "上传中", mask: true });
        const url = await uploadAvatar(tempPath);
        const data = await updateMiniProfile({ avatarUrl: url });
        setMeData(data);
        Taro.hideLoading();
        void Taro.showToast({ title: "头像已更新", icon: "success" });
      } catch (error) {
        Taro.hideLoading();
        const errMsg =
          error instanceof Error
            ? error.message
            : error && typeof error === "object" && "errMsg" in error
              ? String((error as { errMsg?: unknown }).errMsg ?? "")
              : "";
        void Taro.showToast({
          title: errMsg.trim() || "头像更新失败",
          icon: "none"
        });
      }
    })();
  };

  const handleStartEditNickname = () => {
    if (!loggedIn) return;
    setEditingNickname(true);
  };

  const saveNickname = async (value: string) => {
    if (savingNickname || !loggedIn) return;
    const next = value.trim();
    if (!next || next.length > 24) {
      void Taro.showToast({ title: "昵称需为 1~24 个字符", icon: "none" });
      return;
    }
    if (next === meData?.nickname) {
      setEditingNickname(false);
      return;
    }
    setSavingNickname(true);
    try {
      const data = await updateMiniProfile({ nickname: next });
      setMeData(data);
      setEditingNickname(false);
      void Taro.showToast({ title: "昵称已更新", icon: "success" });
    } catch (error) {
      void Taro.showToast({
        title: error instanceof Error ? error.message : "昵称更新失败",
        icon: "none"
      });
    } finally {
      setSavingNickname(false);
    }
  };

  const avatarUrl = meData?.avatarUrl?.trim();
  const avatarSrc = avatarUrl ? avatarDisplaySrc(avatarUrl) : "";
  const nickname = loggedIn ? (meData?.nickname ?? "微信用户") : "未登录";
  const displayId = loggedIn ? (meData?.displayId ?? "") : "";
  const balanceText = loggedIn && meData ? formatBalanceText(meData.walletBalance) : "—";
  const counts = meData?.orderCounts;

  return (
    <View className={`mePage ${role === "worker" ? "mePage--workerBar" : ""}`}>
      <ScrollView className="mePage__scroll" scrollY enhanced showScrollbar={false}>
        <View className="mePage__profileCard">
          <View className="mePage__avatarWrap">
            {loggedIn ? (
              <Button
                className="mePage__avatarBtn"
                openType="chooseAvatar"
                onChooseAvatar={handleChooseAvatar}
                aria-label="更换头像"
              >
                <View className="mePage__avatar">
                  {avatarSrc ? (
                    <Image
                      className="mePage__avatarImg"
                      src={avatarSrc}
                      mode="aspectFill"
                      aria-label="头像"
                    />
                  ) : (
                    <Text className="mePage__avatarText">👤</Text>
                  )}
                </View>
                <View className="mePage__avatarEditBadge">
                  <Text className="mePage__avatarEditBadgeText">编辑</Text>
                </View>
              </Button>
            ) : (
              <View className="mePage__avatar">
                <Text className="mePage__avatarText">👤</Text>
              </View>
            )}
          </View>
          <View className="mePage__profileMain">
            {loggedIn && editingNickname ? (
              <Form onSubmit={(e) => void saveNickname(e.detail.value?.nickname ?? "")}>
                <Input
                  className="mePage__nicknameInput"
                  name="nickname"
                  type="nickname"
                  defaultValue={nickname}
                  focus
                  disabled={savingNickname}
                  placeholder="输入或选择微信昵称"
                  maxlength={24}
                  confirmType="done"
                />
                <View className="mePage__editActions">
                  <Button
                    className="mePage__editButton"
                    disabled={savingNickname}
                    onClick={() => setEditingNickname(false)}
                  >
                    取消
                  </Button>
                  <Button
                    className="mePage__editButton mePage__editButton--save"
                    formType="submit"
                    loading={savingNickname}
                    disabled={savingNickname}
                  >
                    保存
                  </Button>
                </View>
              </Form>
            ) : (
              <View
                className="mePage__nameRow"
                onClick={handleStartEditNickname}
                aria-label={loggedIn ? "点击修改昵称" : undefined}
              >
                <Text className="mePage__nickname">{nickname}</Text>
                {loggedIn && <Text className="mePage__editIcon">✎</Text>}
              </View>
            )}
            {loggedIn && !editingNickname ? (
              <View className="mePage__profileMetaRow">
                <Text className="mePage__profileMeta">{displayId}</Text>
              </View>
            ) : null}
          </View>
          {!loggedIn ? (
            <View className="mePage__balanceAction" onClick={() => setLoginOpen(true)}>
              <Text className="mePage__balanceActionText">登录/注册</Text>
            </View>
          ) : null}
        </View>

        <View className="mePage__switchCard">
          <View
            className={`mePage__switchBtn ${role === "user" ? "mePage__switchBtn--activeUser" : ""}`}
            onClick={handleSwitchToUser}
          >
            <Text className="mePage__switchText">我是老板</Text>
          </View>
          <View
            className={`mePage__switchBtn ${role === "worker" ? "mePage__switchBtn--activeWorker" : ""}`}
            onClick={handleSwitchToWorker}
          >
            <Text className="mePage__switchText">我是打手</Text>
          </View>
        </View>

        <View className="mePage__balanceCard">
          <View className="mePage__balanceLeft">
            <Text className="mePage__balanceLabel">可用余额</Text>
            <Text className="mePage__balanceAmount">{balanceText}</Text>
          </View>
        </View>

        <View className="mePage__sectionCard">
          <View
            className="mePage__sectionHeader"
            onClick={() => handleOpenOrders()}
            aria-label="查看订单列表"
          >
            <Text className="mePage__sectionTitle">订单状态</Text>
            <Text className="mePage__sectionArrow">›</Text>
          </View>
          <View className="mePage__stateRow">
            {ORDER_STATE_DEFS.map((item) => {
              const refund = item.countKey === "refundAfterSale";
              const n = refund
                ? refundBadge && refundBadge.userId === meData?.userId
                  ? refundBadge.count
                  : 0
                : (counts?.[item.countKey] ?? 0);
              return (
                <View
                  key={item.key}
                  className="mePage__stateItem"
                  onClick={() => handleOpenOrders(item.countKey)}
                  aria-label={`${item.label}${n > 0 ? ` ${n} 笔` : ""}`}
                >
                  <View className="mePage__stateIconWrap">
                    <Image
                      className="mePage__stateIcon"
                      src={item.iconSrc}
                      mode="aspectFit"
                      aria-hidden
                    />
                    {n > 0 ? (
                      <View className="mePage__stateBadge">
                        <Text className="mePage__stateBadgeText">{n > 99 ? "99+" : n}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text className="mePage__stateLabel">{item.label}</Text>
                </View>
              );
            })}
          </View>
        </View>

        <View className="mePage__sectionCard">
          {STATIC_MENUS.map((menu) => (
            <View key={menu.key} className="mePage__menuRow" onClick={() => handleMenuClick(menu)}>
              <View className="mePage__menuLeft">
                <Image
                  className="mePage__menuIcon"
                  src={menu.iconSrc}
                  mode="aspectFit"
                  aria-label={`${menu.label}图标`}
                />
                <Text className="mePage__menuLabel">{menu.label}</Text>
              </View>
              <Text className="mePage__menuArrow">›</Text>
            </View>
          ))}
        </View>

        <View className="mePage__serviceBtn" onClick={handleOpenCustomerService}>
          <Text className="mePage__serviceBtnIcon">🎧</Text>
          <Text className="mePage__serviceBtnText">联系在线客服</Text>
        </View>

        {loggedIn ? (
          <View className="mePage__logoutRow">
            <View className="mePage__logoutBtn" onClick={handleLogout} aria-label="退出登录">
              <Text className="mePage__logoutText">退出登录</Text>
            </View>
          </View>
        ) : null}
      </ScrollView>

      {role === "worker" ? <BottomBar role={role} activeKey="me" /> : null}
      <ContactSupportFab from="me" role={role} />

      <LoginModal
        visible={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLoginSuccess={() => {
          setLoggedIn(true);
          setCurrentRole(getRole());
          void loadMe();
        }}
      />
    </View>
  );
};

export default MePage;
