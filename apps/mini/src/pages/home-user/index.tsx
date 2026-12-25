import { InboxBadge } from "../../components/InboxBadge";
import { club, go, type ReturnHome } from "../../services/club";
import {
  CatalogScope,
  useCatalogScope,
  platformLabel,
  matchesScope
} from "../../components/catalog-scope";
import { ListSkeleton, useBatch } from "../../components/ListFeedback";
import { QueryParams } from "../../utils/query-params";
import { View, Text, Swiper, SwiperItem, ScrollView, Input, Image } from "@tarojs/components";
import Taro, { useDidHide, useDidShow } from "@tarojs/taro";
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./index.scss";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import { AppIconFont } from "../../components/icon-font/IconFont";
import searchIcon from "../../assets/font/ui-search.svg";
import noticeIcon from "../../assets/font/ui-notice.svg";
import starIcon from "../../assets/font/ui-star.svg";
import heartFillIcon from "../../assets/font/ui-heartfill.svg";
import { LoginModal } from "../../components/login-modal/LoginModal";
import { getToken } from "../../utils/session";
import { openAppPage } from "../../utils/tab-nav";
import { useTabBarSync } from "../../hooks/useTabBarSync";
import WorkerHomePage from "../home-worker/index";
import { CustomerServicePage } from "../customer-service/index";

import {
  fetchMiniProductCategories,
  fetchMiniProducts,
  peekMiniProducts,
  peekMiniProductCategories,
  productCoverUrl,
  type MiniProductCard,
  type MiniProductCategory
} from "../../services/products";
import { miniImageSrc } from "../../services/mini-me";
import {
  peekMiniBanners,
  peekMiniNotices,
  fetchMiniBanners,
  fetchMiniNotices,
  MiniBanner,
  MiniNotice
} from "../../services/home-content";
import { GUIDE_SECTIONS } from "../guide/guide-content";

type ServiceTab = { key: string; label: string };

type ServiceItem = {
  gamePlatform: string;
  gameName: string;
  id: string;
  categoryKey: string;
  categoryName: string;
  title: string;
  subtitle: string;
  old: string;
  amount: number;
  sales: number;
  price: string;
  coverClassName: string;
  chip: string;
  chipClassName: string;
  imageUrl: string;
};

const DEFAULT_TABS: ServiceTab[] = [{ key: "all", label: "全部类型" }];

const mapTabs = (cats: MiniProductCategory[]) => [
  ...DEFAULT_TABS,
  ...cats.map((c) => ({ key: c.id, label: c.name }))
];
const mapServices = (items: MiniProductCard[]): ServiceItem[] =>
  items.map((item, index) => {
    const coverClassName =
      index % 4 === 0
        ? "userHome__serviceCover--a"
        : index % 4 === 1
          ? "userHome__serviceCover--b"
          : index % 4 === 2
            ? "userHome__serviceCover--c"
            : "userHome__serviceCover--d";
    const resolvedImageUrl = miniImageSrc(productCoverUrl(item));
    return {
      id: item.id,
      categoryKey: item.categoryId,
      gamePlatform: item.gamePlatform,
      gameName: item.gameName,
      categoryName: item.categoryName,
      title: item.name,
      subtitle: item.descriptionLines?.[0] ?? item.stockText ?? "",
      old:
        item.originPrice && item.originPrice > item.price ? "¥" + item.originPrice.toFixed(2) : "",
      amount: item.price,
      sales: item.sales,
      price: `¥${item.price.toFixed(2)}`,
      coverClassName,
      chip: [platformLabel(item.gamePlatform), item.soldOut ? "已售罄" : item.categoryName]
        .filter(Boolean)
        .join(" · "),
      chipClassName: "userHome__coverChip--brand",
      imageUrl: resolvedImageUrl
    };
  });
function HomeBanners({
  banners,
  play,
  openPage
}: {
  banners: MiniBanner[];
  play: boolean;
  openPage: (url?: string | null) => void;
}) {
  const [slide, setSlide] = useState(0);
  // 循环轮播只挂载当前图片与前后相邻图片，保留所有滑块占位。
  const near = (index: number) => {
    const distance = Math.abs(index - (slide < banners.length ? slide : 0));
    return distance <= 1 || distance === banners.length - 1;
  };
  return (
    <Swiper
      className="userHome__bannerSwiper"
      onChange={(event) => setSlide(event.detail.current)}
      indicatorDots
      circular
      autoplay={play && banners.length > 1}
      interval={3500}
      duration={500}
      indicatorColor="rgba(255,255,255,0.30)"
      indicatorActiveColor="#a78bfa"
    >
      {banners.map((banner, index) => (
        <SwiperItem key={banner.id}>
          <View className="userHome__banner" onClick={() => openPage(banner.linkUrl)}>
            {banner.imageUrl && near(index) ? (
              <Image className="userHome__bannerImage" src={banner.imageUrl} mode="aspectFill" />
            ) : null}
            <View className="userHome__bannerOverlay">
              <Text className="userHome__bannerTitle">{banner.title}</Text>
              <Text className="userHome__bannerSubTitle">{banner.subtitle}</Text>
            </View>
          </View>
        </SwiperItem>
      ))}
    </Swiper>
  );
}
const UserHomePage = () => {
  const role = useTabBarSync();
  const [catalog, setCatalog] = useState(() => peekMiniProductCategories() ?? []);
  const { scope, games, categories, choose } = useCatalogScope(catalog);
  const tabs = mapTabs(categories);
  const [activeTypeKey, setActiveTypeKey] = useState<string>("all");
  const snapshot = useRef(peekMiniProducts());
  const [services, setServices] = useState<ServiceItem[]>(() =>
    mapServices(peekMiniProducts() ?? [])
  );
  const [loginOpen, setLoginOpen] = useState(false);
  /** 搜索框草稿，确认后跳转分类页并带上 keyword / categoryId */
  const [searchDraft, setSearchDraft] = useState("");
  const [banners, setBanners] = useState<MiniBanner[]>(() => peekMiniBanners() ?? []);
  const [notices, setNotices] = useState<MiniNotice[]>(() => peekMiniNotices() ?? []);
  const [noticeIndex, setNoticeIndex] = useState(0);
  const [noticePanelOpen, setNoticePanelOpen] = useState(false);
  const [noticeFocusId, setNoticeFocusId] = useState<string | undefined>();
  const [guidePanelOpen, setGuidePanelOpen] = useState(false);
  const [customerPanelOpen, setCustomerPanelOpen] = useState(false);

  const [home, personalize] = useState<ReturnHome>();
  const [retry, reload] = useState(0);
  const [loadState, load] = useState(peekMiniProducts() ? "ready" : "loading");

  const [shown, setShown] = useState(true);
  useDidHide(() => setShown(false));
  const play = shown && !guidePanelOpen && !noticePanelOpen;
  useDidShow(() => {
    setShown(true);
    const token = getToken();
    if (role === "user" && token)
      void club<ReturnHome>("home")
        .then((data) => {
          if (token === getToken()) personalize(data);
        })
        .catch(() => personalize(undefined));
    else personalize(undefined);
    if (role === "user" && (!peekMiniProducts() || snapshot.current !== peekMiniProducts()))
      reload((n) => n + 1);
  });
  useEffect(() => {
    if (role !== "user") return;
    let current = true;
    // 各区独立更新，公告异常不影响轮播图和商品。
    void fetchMiniProductCategories()
      .then((items) => {
        if (current) {
          setCatalog(items);
          setActiveTypeKey((key) => (items.some((c) => c.id === key) ? key : "all"));
        }
      })
      .catch(() => {
        if (current) void Taro.showToast({ title: "分类加载失败", icon: "none" });
      });
    void fetchMiniBanners()
      .then((items) => {
        if (current) setBanners(items);
      })
      .catch(() => console.warn("轮播图加载失败"));
    void fetchMiniNotices()
      .then((items) => {
        if (current) setNotices(items);
      })
      .catch(() => console.warn("公告加载失败"));
    if (!peekMiniProducts()) load("loading");
    void fetchMiniProducts()
      .then((items) => {
        if (!current) return;
        if (snapshot.current !== items) {
          snapshot.current = items;
          setServices(mapServices(items));
        }
        load("ready");
      })
      .catch(() => {
        if (current) load("error");
      });
    return () => {
      current = false;
    };
  }, [role, retry]);

  const [sort, sortBy] = useState("综合");
  const visibleServices = useMemo(
    () =>
      services
        .filter(
          (s) =>
            matchesScope(s, scope) && (activeTypeKey === "all" || s.categoryKey === activeTypeKey)
        )
        .sort((x, y) =>
          sort === "销量"
            ? y.sales - x.sales
            : sort === "价格↑"
              ? x.amount - y.amount
              : sort === "价格↓"
                ? y.amount - x.amount
                : 0
        ),
    [activeTypeKey, services, sort, scope]
  );
  const batch = useBatch(
    JSON.stringify([activeTypeKey, sort, scope]),
    visibleServices.length,
    true
  );

  const handleSelectTypeTab = (typeKey: string) => {
    setActiveTypeKey(typeKey);
  };

  /** 构造分类页路径，与列表筛选参数一致 */
  const buildCategoryListUrl = () => {
    const query = new QueryParams();
    if (scope.gamePlatform) query.set("gamePlatform", scope.gamePlatform);
    if (scope.gameName) query.set("gameName", scope.gameName);
    const trimmedKeyword = searchDraft.trim();
    if (trimmedKeyword.length > 0) {
      query.set("keyword", trimmedKeyword);
    }
    if (activeTypeKey !== "all") {
      query.set("categoryId", activeTypeKey);
    }
    const queryString = query.toString();
    return queryString.length > 0
      ? `/pages/category/index?${queryString}`
      : "/pages/category/index";
  };

  const handleSearchConfirm = () => {
    void openAppPage(buildCategoryListUrl());
  };

  const handleViewAllServices = () => {
    void openAppPage(buildCategoryListUrl());
  };

  const handleServiceCardClick = (serviceId: string) => {
    if (!getToken()) {
      setLoginOpen(true);
      return;
    }

    // TODO(backend): 改为根据 serviceId 查询真实商品详情
    void openAppPage(`/pages/goods-detail/index?id=${encodeURIComponent(serviceId)}`);
  };

  const openNoticePanel = (id?: string) => {
    setNoticeFocusId(id);
    setNoticePanelOpen(true);
  };

  const openPage = (link?: string | null) => {
    if (!link) return;
    const url = "/" + link.trim().replace(/^\//, "");
    if (!/^\/pages\/[\w-]+\/index(?:\?|$)/.test(url)) {
      void Taro.showToast({ title: "仅支持小程序内页面", icon: "none" });
      return;
    }
    if (url.split("?")[0] === "/pages/guide/index") {
      setGuidePanelOpen(true);
      return;
    }
    void openAppPage(url).catch(() => Taro.showToast({ title: "页面暂不可用", icon: "none" }));
  };

  const visibleNotices = noticeFocusId
    ? notices.filter((notice) => notice.id === noticeFocusId)
    : notices;

  if (role === "worker") {
    return (
      <View className="roleHome">
        <WorkerHomePage hideBar />
      </View>
    );
  }

  return (
    <View className="userHome">
      <View className="userHome__topFixed">
        <View className="userHome__brandRow">
          <View className="userHome__brandLeft">
            <View className="userHome__avatar" />
            <Text className="userHome__brandName">澜动电竞</Text>
          </View>
          <View className="userHome__brandRight">
            <View
              className="userHome__iconBtn"
              aria-label="通知"
              onClick={() => (getToken() ? go("/pages/inbox/index") : openNoticePanel())}
            >
              <AppIconFont className="userHome__iconText" name="notice" />
              <InboxBadge />
            </View>
          </View>
        </View>

        <View className="userHome__search" aria-label="搜索服务">
          <Image src={searchIcon} mode="aspectFit" className="userHome__searchIcon" />
          <Input
            className="userHome__searchInput"
            type="text"
            confirmType="search"
            value={searchDraft}
            placeholder="搜索精英代练服务..."
            placeholderClass="userHome__searchPlaceholder"
            onInput={(event) => setSearchDraft(String(event.detail.value ?? ""))}
            onConfirm={handleSearchConfirm}
          />
        </View>
      </View>

      <View className="userHome__content">
        <View className="userHome__header">
          <HomeBanners banners={banners} play={play} openPage={openPage} />

          <View className="userHome__noticeBar">
            <Image src={noticeIcon} mode="aspectFit" className="userHome__noticeIcon" />
            <View className="userHome__noticeBody">
              <Text className="userHome__noticeText userHome__noticeMeasure" aria-hidden>
                {notices[noticeIndex]?.content ?? notices[0]?.content}
              </Text>
              <Swiper
                className="userHome__noticeSwiper"
                onChange={(event) => setNoticeIndex(event.detail.current)}
                circular
                vertical
                autoplay={play && notices.length > 1}
                interval={3000}
                duration={450}
              >
                {notices.map((notice) => (
                  <SwiperItem key={notice.id}>
                    <View
                      className="userHome__noticeItem"
                      onClick={() => openNoticePanel(notice.id)}
                    >
                      <Text className="userHome__noticeText">{notice.content}</Text>
                    </View>
                  </SwiperItem>
                ))}
              </Swiper>
            </View>
          </View>

          <View className="userHome__quickGrid">
            <View
              className="userHome__quickCard userHome__quickCard--left"
              onClick={() => setGuidePanelOpen(true)}
            >
              <View className="userHome__quickTitleRow">
                <Image src={starIcon} mode="aspectFit" className="userHome__quickTitleIcon" />
                <Text className="userHome__quickTitle">下单必看</Text>
              </View>
              <Text className="userHome__quickDesc">派单与售后规则</Text>
            </View>
            <View
              className="userHome__quickCard userHome__quickCard--right"
              onClick={() => openPage("/pages/category/index?sort=sales")}
            >
              <View className="userHome__quickTitleRow">
                <Image src={heartFillIcon} mode="aspectFit" className="userHome__quickTitleIcon" />
                <Text className="userHome__quickTitle">热销服务</Text>
              </View>
              <Text className="userHome__quickDesc">按销量浏览</Text>
            </View>
          </View>
        </View>

        <View
          className="flow-links"
          style={{
            margin: "12px 16px",
            padding: "16px",
            background: "#211e2e",
            color: "#ded2ff",
            borderRadius: "16px"
          }}
          onClick={() => void Taro.navigateTo({ url: "/pages/workers/index" })}
        >
          <Text>找打手</Text>
          <Text style={{ fontSize: "13px" }}>看评价 · 选服务 ›</Text>
        </View>
        {home &&
        (home.active.length > 0 ||
          home.partner ||
          home.online > 0 ||
          home.deals > 0 ||
          home.expiring > 0 ||
          home.frequent.length > 0) ? (
          <View className="flow-card" style={{ margin: "12px 16px" }}>
            <View className="flow-title">我的服务</View>
            {home.active.map((o) => (
              <View
                className="flow-links"
                key={o.id}
                onClick={() =>
                  go("/pages/order-detail/index?id=" + encodeURIComponent(o.id) + "&from=orders")
                }
              >
                {o.serviceTitle}
                <Text>
                  {o.refundStatus === "pending"
                    ? "退款中"
                    : o.status === "pendingPay"
                      ? "待付款"
                      : o.status === "pendingDone"
                        ? "待验收"
                        : o.status === "serving"
                          ? "服务中"
                          : "待接单"}{" "}
                  ›
                </Text>
              </View>
            ))}
            {home.partner && (
              <View className="flow-links">
                <Text onClick={() => go("/pages/workers/index?id=" + home.partner?.id)}>
                  上次合作 · {home.partner.name} {home.partner.online ? "在线" : "休息中"}
                </Text>
                {home.partner.productId && (
                  <Text
                    onClick={() =>
                      go(
                        "/pages/checkout/index?id=" +
                          home.partner?.productId +
                          "&again=" +
                          home.partner?.order
                      )
                    }
                  >
                    再次下单 ›
                  </Text>
                )}
              </View>
            )}
            {home.frequent.map((p) => (
              <View
                key={p.id}
                className="flow-links"
                onClick={() => go("/pages/goods-detail/index?id=" + encodeURIComponent(p.id))}
              >
                常买 · {p.name}
                <Text>¥{Number(p.price).toFixed(2)} ›</Text>
              </View>
            ))}
            {home.online > 0 && (
              <View onClick={() => go("/pages/workers/index?mode=favorites")}>
                收藏打手 {home.online} 人在线 ›
              </View>
            )}
            {home.deals > 0 && (
              <View onClick={() => go("/pages/club/index?mode=products")}>
                {home.deals} 件收藏商品降价 ›
              </View>
            )}
            {home.expiring > 0 && (
              <View onClick={() => go("/pages/club/index")}>
                {home.expiring} 张券将在 3 天内过期 ›
              </View>
            )}
          </View>
        ) : null}
        <View className="userHome__sectionHeader">
          <Text className="userHome__sectionTitle">精英服务</Text>
          <View
            className="userHome__sectionAction"
            onClick={handleViewAllServices}
            role="button"
            aria-label="查看全部服务"
          >
            <Text className="userHome__sectionActionText">查看全部</Text>
          </View>
        </View>

        <View style={{ padding: "6px 16px 0" }}>
          <CatalogScope
            scope={scope}
            games={games}
            onChange={(v) => {
              choose(v);
              setActiveTypeKey("all");
            }}
          />
        </View>
        <ScrollView className="userHome__tabsScroll" scrollX enhanced showScrollbar={false}>
          <View className="userHome__tabs">
            {tabs.map((tab) => {
              const isActive = tab.key === activeTypeKey;
              return (
                <View
                  key={tab.key}
                  className={`userHome__tab ${isActive ? "userHome__tab--active" : ""}`}
                  onClick={() => handleSelectTypeTab(tab.key)}
                >
                  <Text
                    className={`userHome__tabText ${isActive ? "userHome__tabText--active" : ""}`}
                  >
                    {tab.label}
                  </Text>
                </View>
              );
            })}
          </View>
        </ScrollView>

        <View className="userHome__sortBar">
          {["综合", "销量", "价格"].map((label) => {
            const price = label === "价格";
            const active = price ? sort.startsWith("价格") : sort === label;
            const next = price ? (sort === "价格↑" ? "价格↓" : "价格↑") : label;
            return (
              <View
                key={label}
                className={
                  active ? "userHome__sortItem userHome__sortItem--active" : "userHome__sortItem"
                }
                role="button"
                aria-label={price ? "按价格" + (next === "价格↑" ? "升序" : "降序") : label}
                onClick={() => sortBy(next)}
              >
                <Text>{label}</Text>
                {price && (
                  <View className="userHome__sortArrows">
                    <View
                      className={
                        sort === "价格↑" ? "userHome__up userHome__arrowOn" : "userHome__up"
                      }
                    />
                    <View
                      className={
                        sort === "价格↓" ? "userHome__down userHome__arrowOn" : "userHome__down"
                      }
                    />
                  </View>
                )}
              </View>
            );
          })}
        </View>
        <View className="userHome__cardGrid">
          {visibleServices.slice(0, batch.size).map((service, index) => (
            <View
              key={service.id}
              className="userHome__serviceCard"
              onClick={() => handleServiceCardClick(service.id)}
              aria-label={`选择${service.categoryName}服务`}
            >
              <View className={`userHome__serviceCover ${service.coverClassName}`}>
                {service.imageUrl ? (
                  <Image
                    className="userHome__serviceImage"
                    lazyLoad={index >= 4}
                    src={service.imageUrl}
                    onError={() =>
                      setServices((list) =>
                        list.map((item) =>
                          item.id === service.id ? { ...item, imageUrl: "" } : item
                        )
                      )
                    }
                    mode="aspectFill"
                  />
                ) : (
                  <Text>暂无图片</Text>
                )}
                <Text className={`userHome__coverChip ${service.chipClassName}`}>
                  {service.chip}
                </Text>
              </View>
              {games.length > 1 && <Text className="catalogPath">{service.gameName}</Text>}
              <Text className="userHome__serviceName">{service.title}</Text>
              <Text className="userHome__serviceSub">{service.subtitle}</Text>
              <View className="userHome__serviceBottom">
                <Text className="userHome__servicePrice">{service.price}</Text>
                <Text className="flow-old">{service.old}</Text>
                <Text style={{ fontSize: "20rpx", color: "#bbb" }}>已售{service.sales}</Text>
              </View>
            </View>
          ))}
          {batch.footer}
          {visibleServices.length === 0 && loadState === "loading" ? (
            <ListSkeleton grid={true} />
          ) : visibleServices.length === 0 ? (
            <View className="userHome__emptyState">
              <Text
                className="userHome__emptyStateText"
                onClick={() => {
                  if (loadState === "error") reload((v) => v + 1);
                }}
              >
                {loadState === "error"
                  ? "加载失败，点击重试"
                  : loadState === "loading"
                    ? "加载中…"
                    : "暂无该分类服务，试试其他筛选项"}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {customerPanelOpen ? null : <ContactSupportFab from="home-user" role={role} />}

      <LoginModal visible={loginOpen} onClose={() => setLoginOpen(false)} />

      {noticePanelOpen ? (
        <View className="userHome__noticePanel">
          <View className="userHome__noticePanelHeader">
            <View
              className="userHome__noticePanelBack"
              aria-label="返回"
              onClick={() => setNoticePanelOpen(false)}
            >
              <Text className="userHome__noticePanelBackText">返回</Text>
            </View>
            <Text className="userHome__noticePanelTitle">平台公告</Text>
          </View>
          <ScrollView className="userHome__noticePanelBody" scrollY enhanced showScrollbar={false}>
            {visibleNotices.length ? (
              visibleNotices.map((notice) => (
                <View key={notice.id} className="userHome__noticePanelCard">
                  <Text className="userHome__noticePanelCopy">{notice.content}</Text>
                  {notice.imageUrl ? (
                    <Image
                      className="userHome__noticePanelImage"
                      mode="widthFix"
                      src={notice.imageUrl}
                      onClick={() => Taro.previewImage({ urls: [notice.imageUrl!] })}
                    />
                  ) : null}
                </View>
              ))
            ) : (
              <Text className="userHome__noticePanelHint">
                {notices.length ? "暂无公告" : "加载中…"}
              </Text>
            )}
          </ScrollView>
        </View>
      ) : null}

      {guidePanelOpen ? (
        <View
          className="userHome__noticePanel userHome__guidePanel"
          style={{ paddingBottom: "calc(48px + env(safe-area-inset-bottom))" }}
        >
          <View className="userHome__noticePanelHeader">
            <Text className="userHome__noticePanelTitle">下单必看</Text>
          </View>
          <ScrollView className="userHome__noticePanelBody" scrollY enhanced showScrollbar={false}>
            {GUIDE_SECTIONS.map((section) => (
              <View key={section.title} className="userHome__guidePanelCard">
                <Text className="userHome__guidePanelTitle">{section.title}</Text>
                <Text className="userHome__noticePanelCopy">{section.text}</Text>
              </View>
            ))}
          </ScrollView>
          <View className="userHome__guideFooter">
            <View
              className="userHome__guidePanelAction userHome__guideReturn"
              role="button"
              onClick={() => setGuidePanelOpen(false)}
            >
              <Text>返回</Text>
            </View>
            <View
              role="button"
              className="userHome__guidePanelAction"
              onClick={() => {
                setGuidePanelOpen(false);
                setCustomerPanelOpen(true);
              }}
            >
              <Text className="userHome__guidePanelActionText">联系客服1</Text>
            </View>
          </View>
        </View>
      ) : null}

      {customerPanelOpen ? (
        <CustomerServicePage
          embedded
          from="guide"
          role={role}
          onBack={() => setCustomerPanelOpen(false)}
        />
      ) : null}
    </View>
  );
};

export default UserHomePage;
