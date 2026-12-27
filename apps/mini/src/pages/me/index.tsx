import { checkWorkerAccess } from "../../services/worker-access";
import { setRole } from "../../utils/role";
import { club, type ReturnHome } from "../../services/club";
import { View, Text, Image, Button, Form, Input } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useCallback, useRef, useState } from "react";
import "./index.scss";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import { openAppPage, openRoleHome } from "../../utils/tab-nav";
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
import { getToken } from "../../utils/session";
import { LoginModal } from "../../components/login-modal/LoginModal";
import { syncOrderReads, waitForOrderReads } from "../../services/refund-inbox";
import type { MiniOrderTabCounts } from "../../services/orders";
import WorkerJoinPage, { type WorkerJoinSubmitResult } from "../worker-join/WorkerJoinForm";
import WorkerJoinProgressPage from "../worker-join-progress/WorkerJoinProgress";
import { CustomerServicePage } from "../customer-service/index";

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

const NICKNAME_LIMIT = 24;
// 与后端一致，去掉首尾空白后计算长度。
const nicknameLength = (value: string) => value.trim().length;
const MePage = () => {
  const role = useTabBarSync();
  const [welfare, showClub] = useState(false);
  const [loggedIn, setLoggedIn] = useState(() => Boolean(getToken()));
  const [loginOpen, setLoginOpen] = useState(false);
  const [meData, setMeData] = useState<MiniMePayload | null>(() =>
    getToken() ? peekMiniMe() : null
  );
  const [draftLength, setDraftLength] = useState(0);
  const [editingNickname, setEditingNickname] = useState(false);
  const [savingNickname, setSavingNickname] = useState(false);
  const [avatarFailure, setAvatarFailure] = useState<{ url: string; src: string } | null>(null);
  const [joinPanel, setJoinPanel] = useState<"loading" | "form" | "progress" | null>(null);
  const [customerPanelOpen, setCustomerPanelOpen] = useState(false);
  const [joinProgressSeed, setJoinProgressSeed] = useState<WorkerJoinSubmitResult | null>(null);

  const loadId = useRef(0);
  const loadMe = useCallback(async () => {
    const id = ++loadId.current;
    if (!getToken()) {
      setMeData(null);
      return;
    }
    try {
      await waitForOrderReads();
      if (id !== loadId.current || !getToken()) return;
      let data = await fetchMiniMe(true);
      if (id !== loadId.current || !getToken()) return;
      if (data.unreadOrderCounts && (await syncOrderReads(data.userId)))
        data = await fetchMiniMe(true);
      if (id === loadId.current && getToken()) setMeData(data);
    } catch {
      /* 加载失败不使用订单总数覆盖已读结果 */
    }
  }, []);

  const handled = useRef(false);
  useDidShow(() => {
    const token = getToken();
    if (process.env.TARO_ENV === "h5" && !handled.current) {
      const target = new URLSearchParams(location.hash.split("?")[1]).get("workerOrder");
      if (target && /^[a-z0-9_-]{1,64}$/i.test(target)) {
        handled.current = true;
        if (!token) setLoginOpen(true);
        else
          void checkWorkerAccess()
            .then(() => {
              if (getToken() !== token || !location.hash.startsWith("#/pages/me/index")) return;
              setRole("worker");
              return Taro.navigateTo({
                url: "/pages/worker-order-detail/index?id=" + encodeURIComponent(target)
              });
            })
            .catch(() => Taro.showToast({ title: "暂时无法打开派单，请查看工作台", icon: "none" }));
      }
    }
    if (token && role === "user")
      void club<ReturnHome>("home")
        .then((data) => {
          if (token === getToken()) showClub(data.welfare);
        })
        .catch(() => showClub(false));
    else showClub(false);
    setAvatarFailure(null);
    const nextLoggedIn = Boolean(getToken());
    setLoggedIn((prev) => (prev === nextLoggedIn ? prev : nextLoggedIn));
    if (nextLoggedIn) void loadMe();
    else setMeData(null);
  });

  const handleLogout = () => {
    setEditingNickname(false);
    ++loadId.current;
    setJoinPanel(null);
    logoutMiniUser();
    setLoggedIn(false);
    setMeData(null);
    void Taro.showToast({ title: "已退出登录", icon: "none" });
  };

  const handleSwitchToUser = () => {
    void openRoleHome("user").catch(() => {
      void Taro.showToast({ title: "切换失败，请重试", icon: "none" });
    });
  };

  const [checkingWorker, setCheckingWorker] = useState(false);
  const handleSwitchToWorker = () => {
    if (checkingWorker) return;
    if (!getToken()) {
      setLoginOpen(true);
      return;
    }
    void (async () => {
      try {
        setCheckingWorker(true);
        const progress = await fetchWorkerJoinProgress();
        if (progress?.status === "approved") {
          await openRoleHome("worker");
          setJoinPanel(null);
          setJoinProgressSeed(null);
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
            setJoinProgressSeed(null);
            setJoinPanel("form");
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
      } finally {
        setCheckingWorker(false);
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
    setCustomerPanelOpen(true);
  };

  const handleOpenWorkerJoin = () => {
    if (!getToken()) {
      void Taro.showToast({ title: "请先登录", icon: "none" });
      return;
    }
    if (joinPanel) return;
    setJoinPanel("loading");
    void (async () => {
      try {
        const progress = await fetchWorkerJoinProgress();
        if (!progress) {
          setJoinProgressSeed(null);
          setJoinPanel("form");
          return;
        }
        setJoinProgressSeed({ status: progress.status, refNo: progress.refNo });
        setJoinPanel("progress");
      } catch (error) {
        setJoinPanel(null);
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

  const handleChooseAvatar = (tempPath?: string) => {
    if (!tempPath) return;
    void (async () => {
      try {
        void Taro.showLoading({ title: "上传中", mask: true });
        const url = await uploadAvatar(tempPath);
        const data = await updateMiniProfile({ avatarUrl: url });
        setAvatarFailure(null);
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
    setDraftLength(nicknameLength(nickname));
    setEditingNickname(true);
  };

  const saveNickname = async (value: string) => {
    if (savingNickname || !loggedIn) return;
    const next = value.trim();
    if (!next || next.length > NICKNAME_LIMIT) {
      setDraftLength(next.length);
      void Taro.showToast({
        title: next ? `昵称最多 ${NICKNAME_LIMIT} 个字符` : "昵称不能为空",
        icon: "none"
      });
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
  const avatarPrimary = avatarUrl ? avatarDisplaySrc(avatarUrl) : "";
  const avatarSrc =
    avatarUrl && avatarFailure?.url === avatarUrl
      ? avatarFailure.src === avatarUrl
        ? ""
        : avatarUrl
      : avatarPrimary;
  const nickname = loggedIn ? (meData?.nickname ?? "微信用户") : "未登录";
  const displayId = loggedIn ? (meData?.displayId ?? "") : "";
  const balanceText = loggedIn && meData ? formatBalanceText(meData.walletBalance) : "—";
  const counts = meData?.unreadOrderCounts ?? meData?.orderCounts;

  return (
    <View className="mePage">
      <View className="mePage__scroll">
        <View className="mePage__profileCard">
          <View className="mePage__avatarWrap">
            {loggedIn ? (
              <Button
                className="mePage__avatarBtn"
                openType={process.env.TARO_ENV === "h5" ? undefined : "chooseAvatar"}
                onChooseAvatar={(event) => handleChooseAvatar(event.detail.avatarUrl)}
                onClick={() => {
                  if (process.env.TARO_ENV === "h5") {
                    void Taro.chooseImage({ count: 1 })
                      .then((result) => handleChooseAvatar(result.tempFilePaths[0]))
                      .catch(() => undefined);
                  }
                }}
                aria-label="更换头像"
              >
                <View className="mePage__avatar">
                  {avatarSrc ? (
                    <Image
                      className="mePage__avatarImg"
                      key={avatarSrc}
                      src={avatarSrc}
                      onError={() => {
                        if (avatarUrl) setAvatarFailure({ url: avatarUrl, src: avatarSrc });
                      }}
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
                  type={process.env.TARO_ENV === "h5" ? "text" : "nickname"}
                  defaultValue={nickname}
                  focus
                  disabled={savingNickname}
                  placeholder={process.env.TARO_ENV === "h5" ? "输入昵称" : "输入或选择微信昵称"}
                  maxlength={-1}
                  onInput={(e) => setDraftLength(nicknameLength(e.detail.value ?? ""))}
                  onBlur={(e) => setDraftLength(nicknameLength(e.detail.value ?? ""))}
                  confirmType="done"
                />
                <Text
                  className={
                    draftLength > NICKNAME_LIMIT
                      ? "mePage__nicknameHint mePage__nicknameHint--error"
                      : "mePage__nicknameHint"
                  }
                >
                  {draftLength > NICKNAME_LIMIT
                    ? `最多 ${NICKNAME_LIMIT} 个字符，已超出 ${draftLength - NICKNAME_LIMIT} 个`
                    : draftLength === NICKNAME_LIMIT
                      ? `已达 ${NICKNAME_LIMIT} 个字符上限`
                      : `${draftLength}/${NICKNAME_LIMIT}`}
                </Text>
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
            <Text className="mePage__switchText">{checkingWorker ? "验证中…" : "我是打手"}</Text>
          </View>
        </View>

        {role === "user" ? (
          <View className="mePage__balanceCard">
            <View className="mePage__balanceLeft">
              <Text className="mePage__balanceLabel">老板余额</Text>
              <Text className="mePage__balanceAmount">{balanceText}</Text>
            </View>
          </View>
        ) : loggedIn ? (
          <View
            className="mePage__balanceCard"
            onClick={() => void Taro.navigateTo({ url: "/pages/withdraw/index" })}
          >
            <Text className="mePage__sectionTitle">打手收益与押金</Text>
            <Text className="mePage__balanceActionText">查看与提现 ›</Text>
          </View>
        ) : null}

        {role === "worker" && (
          <View
            className="mePage__sectionCard"
            onClick={() => void Taro.navigateTo({ url: "/pages/worker-hub/index" })}
          >
            打手中心 · 资料、晋级与申诉 ›
          </View>
        )}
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
              const n = counts?.[item.countKey] ?? 0;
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
          {role === "user" &&
            loggedIn &&
            [
              ["我的收藏 · 打手", "workers/index?mode=favorites"],
              ["收藏商品", "club/index?mode=products"],
              ["最近合作", "workers/index?mode=recent"],
              ...(welfare ? [["会员与福利", "club/index"]] : []),
              ["消息中心", "inbox/index"],
              ["客服工单", "club/index?mode=tickets"]
            ].map(([title, path]) => (
              <View key={path}>
                <View className="flow-title">
                  {path.includes("favorites")
                    ? "收藏与合作"
                    : path === "club/index"
                      ? "我的权益"
                      : path.includes("tickets")
                        ? "订单支持"
                        : ""}
                </View>
                <View
                  key={path}
                  className="mePage__menuRow"
                  onClick={() => void Taro.navigateTo({ url: "/pages/" + path })}
                >
                  <Text className="mePage__menuLabel">{title}</Text>
                  <Text className="mePage__menuArrow">›</Text>
                </View>
              </View>
            ))}
          <View className="flow-title">更多服务</View>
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
      </View>

      {joinPanel || customerPanelOpen ? null : <ContactSupportFab from="me" role={role} />}

      {customerPanelOpen ? (
        <CustomerServicePage
          embedded
          from="me"
          role={role}
          onBack={() => setCustomerPanelOpen(false)}
        />
      ) : null}

      <View className="mePage__joinPanel" style={{ display: joinPanel ? "block" : "none" }}>
        {joinPanel === "loading" ? (
          <View className="mePage__joinLoading">正在加载入驻资料…</View>
        ) : null}
        {joinPanel === "form" ? (
          <WorkerJoinPage
            embedded
            onBack={() => setJoinPanel(null)}
            onSubmitted={(result) => {
              setJoinProgressSeed(result);
              setJoinPanel("progress");
            }}
          />
        ) : null}
        {joinPanel === "progress" ? (
          <WorkerJoinProgressPage
            embedded
            status={
              joinProgressSeed?.status === "submitted" ||
              joinProgressSeed?.status === "reviewing" ||
              joinProgressSeed?.status === "approved" ||
              joinProgressSeed?.status === "rejected"
                ? joinProgressSeed.status
                : "reviewing"
            }
            refNo={joinProgressSeed?.refNo}
            onBack={() => setJoinPanel(null)}
            onSwitchToWorker={handleSwitchToWorker}
            onResubmit={() => {
              setJoinProgressSeed(null);
              setJoinPanel("form");
            }}
          />
        ) : null}
      </View>

      <LoginModal
        visible={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLoginSuccess={() => {
          setLoggedIn(true);
          void loadMe();
        }}
      />
    </View>
  );
};

export default MePage;
