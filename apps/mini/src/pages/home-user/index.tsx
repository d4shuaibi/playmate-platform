import { QueryParams } from "../../utils/query-params";
import { View, Text, Swiper, SwiperItem, ScrollView, Input, Image } from "@tarojs/components";
import Taro from "@tarojs/taro";
import React, { useEffect, useMemo, useState } from "react";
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
import { prefetchUserTabData } from "../../utils/tab-prefetch";
import { fetchMiniProductCategories, fetchMiniProducts } from "../../services/products";
import {
  fetchMiniBanners,
  fetchMiniNotices,
  MiniBanner,
  MiniNotice
} from "../../services/home-content";
import { GUIDE_SECTIONS } from "../guide/guide-content";

type ServiceTab = { key: string; label: string };

type ServiceItem = {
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

const UserHomePage = () => {
  const role = useTabBarSync();
  const [tabs, setTabs] = useState<ServiceTab[]>(DEFAULT_TABS);
  const [activeTypeKey, setActiveTypeKey] = useState<string>("all");
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [loginOpen, setLoginOpen] = useState(false);
  /** 搜索框草稿，确认后跳转分类页并带上 keyword / categoryId */
  const [searchDraft, setSearchDraft] = useState("");
  const [banners, setBanners] = useState<MiniBanner[]>([]);
  const [notices, setNotices] = useState<MiniNotice[]>([]);
  const [noticePanelOpen, setNoticePanelOpen] = useState(false);
  const [noticeFocusId, setNoticeFocusId] = useState<string | undefined>();
  const [guidePanelOpen, setGuidePanelOpen] = useState(false);
  const [customerPanelOpen, setCustomerPanelOpen] = useState(false);

  useEffect(() => {
    prefetchUserTabData();
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const categories = await fetchMiniProductCategories();
        setTabs([
          { key: "all", label: "全部类型" },
          ...categories.map((c) => ({ key: c.id, label: c.name }))
        ]);
      } catch (error) {
        console.error(
          "[home] categories error:",
          error instanceof Error ? error.message : JSON.stringify(error)
        );
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载类型失败",
          icon: "none"
        });
      }
    })();
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [bannersData, noticesData] = await Promise.all([
          fetchMiniBanners(),
          fetchMiniNotices()
        ]);
        setBanners(bannersData);
        setNotices(noticesData);
      } catch (error) {
        console.error(
          "[home] home content error:",
          error instanceof Error ? error.message : JSON.stringify(error)
        );
      }
    })();
  }, []);

  const [retry, reload] = useState(0);
  const [loadState, load] = useState("loading");
  useEffect(() => {
    let current = true;
    load("loading");
    setServices([]);
    void (async () => {
      try {
        const items = await fetchMiniProducts({
          categoryId: activeTypeKey === "all" ? undefined : activeTypeKey
        });
        if (!current) return;
        load("ready");
        setServices(
          items.map((item, index) => {
            const coverClassName =
              index % 4 === 0
                ? "userHome__serviceCover--a"
                : index % 4 === 1
                  ? "userHome__serviceCover--b"
                  : index % 4 === 2
                    ? "userHome__serviceCover--c"
                    : "userHome__serviceCover--d";
            const resolvedImageUrl = item.heroImages?.[0] ?? item.imageUrl ?? "";
            return {
              id: item.id,
              categoryKey: item.categoryId,
              categoryName: item.categoryName,
              title: item.name,
              subtitle: item.descriptionLines?.[0] ?? item.stockText ?? "",
              old:
                item.originPrice && item.originPrice > item.price
                  ? "¥" + item.originPrice.toFixed(2)
                  : "",
              amount: item.price,
              sales: item.sales,
              price: `¥${item.price.toFixed(2)}`,
              coverClassName,
              chip: item.soldOut ? "已售罄" : item.categoryName,
              chipClassName: "userHome__coverChip--brand",
              imageUrl: resolvedImageUrl
            };
          })
        );
      } catch (error) {
        if (!current) return;
        load("error");
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载服务失败",
          icon: "none"
        });
      }
    })();
    return () => {
      current = false;
    };
  }, [activeTypeKey, retry]);

  const [sort, sortBy] = useState("综合");
  const visibleServices = useMemo(
    () =>
      services
        .filter((s) => activeTypeKey === "all" || s.categoryKey === activeTypeKey)
        .sort((x, y) =>
          sort === "销量"
            ? y.sales - x.sales
            : sort === "价格↑"
              ? x.amount - y.amount
              : sort === "价格↓"
                ? y.amount - x.amount
                : 0
        ),
    [activeTypeKey, services, sort]
  );

  const handleSelectTypeTab = (typeKey: string) => {
    setActiveTypeKey(typeKey);
  };

  /** 构造分类页路径，与列表筛选参数一致 */
  const buildCategoryListUrl = () => {
    const query = new QueryParams();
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
    return <WorkerHomePage hideBar />;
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
            <View className="userHome__iconBtn" aria-label="通知" onClick={() => openNoticePanel()}>
              <AppIconFont className="userHome__iconText" name="notice" />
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
          <Swiper
            className="userHome__bannerSwiper"
            indicatorDots
            circular
            autoplay
            interval={3500}
            duration={500}
            indicatorColor="rgba(255,255,255,0.30)"
            indicatorActiveColor="#a78bfa"
          >
            {banners.map((banner) => (
              <SwiperItem key={banner.id}>
                <View className="userHome__banner" onClick={() => openPage(banner.linkUrl)}>
                  {banner.imageUrl ? (
                    <Image
                      className="userHome__bannerImage"
                      src={banner.imageUrl}
                      mode="aspectFill"
                    />
                  ) : null}
                  <View className="userHome__bannerOverlay">
                    <Text className="userHome__bannerTitle">{banner.title}</Text>
                    <Text className="userHome__bannerSubTitle">{banner.subtitle}</Text>
                  </View>
                </View>
              </SwiperItem>
            ))}
          </Swiper>

          <View className="userHome__noticeBar">
            <Image src={noticeIcon} mode="aspectFit" className="userHome__noticeIcon" />
            <Swiper
              className="userHome__noticeSwiper"
              circular
              vertical
              autoplay
              interval={3000}
              duration={450}
            >
              {notices.map((notice) => (
                <SwiperItem key={notice.id}>
                  <View className="userHome__noticeItem" onClick={() => openNoticePanel(notice.id)}>
                    <Text className="userHome__noticeText">{notice.content}</Text>
                  </View>
                </SwiperItem>
              ))}
            </Swiper>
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
          {visibleServices.map((service) => (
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
              <Text className="userHome__serviceName">{service.title}</Text>
              <Text className="userHome__serviceSub">{service.subtitle}</Text>
              <View className="userHome__serviceBottom">
                <Text className="userHome__servicePrice">{service.price}</Text>
                <Text className="flow-old">{service.old}</Text>
                <Text style={{ fontSize: "20rpx", color: "#bbb" }}>已售{service.sales}</Text>
              </View>
            </View>
          ))}
          {visibleServices.length === 0 ? (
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
        <View className="userHome__noticePanel">
          <View className="userHome__noticePanelHeader">
            <View
              className="userHome__noticePanelBack"
              aria-label="返回"
              onClick={() => setGuidePanelOpen(false)}
            >
              <Text className="userHome__noticePanelBackText">返回</Text>
            </View>
            <Text className="userHome__noticePanelTitle">下单必看</Text>
          </View>
          <ScrollView className="userHome__noticePanelBody" scrollY enhanced showScrollbar={false}>
            {GUIDE_SECTIONS.map((section) => (
              <View key={section.title} className="userHome__guidePanelCard">
                <Text className="userHome__guidePanelTitle">{section.title}</Text>
                <Text className="userHome__noticePanelCopy">{section.text}</Text>
              </View>
            ))}
            <View
              className="userHome__guidePanelAction"
              onClick={() => {
                setGuidePanelOpen(false);
                setCustomerPanelOpen(true);
              }}
            >
              <Text className="userHome__guidePanelActionText">联系客服</Text>
            </View>
          </ScrollView>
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
