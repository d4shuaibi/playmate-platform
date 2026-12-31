import {
  CatalogScope,
  useCatalogScope,
  platformLabel,
  matchesScope
} from "../../components/catalog-scope";
import { ListSkeleton, useBatch } from "../../components/ListFeedback";
import { View, Text, ScrollView, Input, Image } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useEffect, useMemo, useRef, useState } from "react";
import "./index.scss";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import IncomePage from "../income/index";
import {
  fetchMiniProductCategories,
  fetchMiniProducts,
  peekMiniProductCategories,
  peekMiniProducts,
  productCoverUrl
} from "../../services/products";
import { miniImageSrc } from "../../services/mini-me";
import { consumeCategoryTabIntent, navigateToPage } from "../../utils/tab-nav";
import { useTabBarSync } from "../../hooks/useTabBarSync";

type ServiceCategory = { key: string; label: string; subtitle: string };
type ServiceCard = {
  id: string;
  categoryKey: string;
  gameName: string;
  gamePlatform: string;
  title: string;
  desc: string;
  priceText: string;
  image: string;
  sales: number;
  price: number;
  old: string;
  soldOut: boolean;
  soldText: string;
};

const toServiceCategories = (cats: Array<{ id: string; name: string }>): ServiceCategory[] => [
  { key: "", label: "全部", subtitle: "全部服务" },
  ...cats.map((item) => ({
    key: item.id,
    label: item.name,
    subtitle: item.name
  }))
];

const toServiceCards = (
  items: Array<{
    id: string;
    categoryId: string;
    gameName: string;
    gamePlatform: string;
    name: string;
    descriptionLines?: string[];
    price: number;
    heroImages?: string[];
    imageUrl: string;
    sales: number;
    originPrice: number | null;
    soldOut: boolean;
  }>
): ServiceCard[] =>
  items.map((item) => ({
    id: item.id,
    categoryKey: item.categoryId,
    gamePlatform: item.gamePlatform,
    gameName: item.gameName,
    title: item.name,
    desc: item.descriptionLines?.[0] ?? "",
    priceText: `¥${item.price.toFixed(2)}`,
    image: miniImageSrc(productCoverUrl(item)),
    sales: item.sales,
    price: item.price,
    old: item.originPrice && item.originPrice > item.price ? "¥" + item.originPrice.toFixed(2) : "",
    soldOut: item.soldOut,
    soldText: "已售 " + item.sales
  }));

const CategoryPage = () => {
  const role = useTabBarSync();
  const [sort, sortBy] = useState(
    Taro.getCurrentInstance().router?.params.sort === "sales" ? "销量" : "综合"
  );
  const [catalog, setCatalog] = useState(() => peekMiniProductCategories() ?? []);
  const snapshot = useRef(peekMiniProducts());
  const [services, setServices] = useState<ServiceCard[]>(() => {
    const cached = peekMiniProducts();
    return cached ? toServiceCards(cached) : [];
  });
  const initial = Taro.getCurrentInstance().router?.params;
  const { scope, games, categories: scoped, choose } = useCatalogScope(catalog, initial);
  const categories = useMemo(() => toServiceCategories(scoped), [scoped]);
  const [activeCategoryKey, setActiveCategoryKey] = useState(() =>
    String(initial?.categoryId ?? "")
  );
  const [keyword, setKeyword] = useState(() => String(initial?.keyword ?? ""));
  const [revision, refresh] = useState(0);
  const [status, setStatus] = useState(peekMiniProducts() ? "ready" : "loading");
  const [search, setSearch] = useState<{ term: string; items: ServiceCard[] } | null>(null);
  const term = keyword.trim();

  useDidShow(() => {
    void Taro.setNavigationBarTitle({ title: role === "worker" ? "收益" : "服务分类" });
    if (role !== "user") return;
    const intent = consumeCategoryTabIntent();
    if (intent) {
      choose({ gamePlatform: intent.gamePlatform, gameName: intent.gameName });
      setKeyword(intent.keyword?.trim() ?? "");
      setActiveCategoryKey(intent.categoryId?.trim() ?? "");
      sortBy(intent.sort === "sales" ? "销量" : "综合");
    }
    if (!peekMiniProducts() || snapshot.current !== peekMiniProducts()) refresh((n) => n + 1);
  });

  useEffect(() => {
    void Taro.setNavigationBarTitle({ title: role === "worker" ? "收益" : "服务分类" });
    if (role !== "user") return;
    let current = true;
    void fetchMiniProductCategories()
      .then((items) => {
        if (!current) return;
        const next = toServiceCategories(items);
        setCatalog(items);
        setActiveCategoryKey((key) => (next.some((c) => c.key === key) ? key : ""));
      })
      .catch(() => {
        if (current) void Taro.showToast({ title: "分类加载失败", icon: "none" });
      });
    if (!peekMiniProducts()) setStatus("loading");
    void fetchMiniProducts()
      .then((items) => {
        if (!current) return;
        if (snapshot.current !== items) {
          snapshot.current = items;
          setServices(toServiceCards(items));
        }
        setStatus("ready");
      })
      .catch(() => {
        if (current) setStatus("error");
      });
    return () => {
      current = false;
    };
  }, [role, revision]);

  // 先展示本地匹配，再等待后端确认。快速输入时只请求最终关键词。
  useEffect(() => {
    setSearch(null);
    if (!term || role !== "user") return;
    let current = true;
    const timer = setTimeout(() => {
      void fetchMiniProducts({ keyword: term })
        .then((items) => {
          if (current) setSearch({ term, items: toServiceCards(items) });
        })
        .catch(() => {
          if (current) void Taro.showToast({ title: "搜索失败，已显示本地匹配", icon: "none" });
        });
    }, 260);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, role, revision]);

  const activeCategory = useMemo(
    () => categories.find((c) => c.key === activeCategoryKey) ?? categories[0],
    [activeCategoryKey, categories]
  );

  const visibleServices = useMemo(
    () =>
      (search?.term === term ? search.items : services)
        .filter(
          (s) =>
            matchesScope(s, scope) &&
            (!activeCategoryKey || s.categoryKey === activeCategoryKey) &&
            (!term ||
              search?.term === term ||
              s.title.toLowerCase().includes(term.toLowerCase()) ||
              s.id.toLowerCase().includes(term.toLowerCase()))
        )
        .sort((x, y) =>
          sort === "销量"
            ? y.sales - x.sales
            : sort === "价格↑"
              ? x.price - y.price
              : sort === "价格↓"
                ? y.price - x.price
                : 0
        ),
    [services, sort, activeCategoryKey, term, search, scope]
  );
  const batch = useBatch(
    JSON.stringify([activeCategoryKey, term, sort, scope]),
    visibleServices.length,
    false
  );

  const handleBuy = (service: ServiceCard) => {
    void navigateToPage(`/pages/goods-detail/index?id=${encodeURIComponent(service.id)}`);
  };

  if (role === "worker") {
    return <IncomePage hideBar />;
  }

  return (
    <View className="categoryPage">
      <View className="categoryPage__topBar">
        <View className="categoryPage__searchRow">
          <Text className="categoryPage__searchIcon">⌕</Text>
          <View className="categoryPage__searchBox">
            <Input
              className="categoryPage__searchInput"
              value={keyword}
              onInput={(e) => setKeyword(String(e.detail.value ?? ""))}
              placeholder="搜索服务内容..."
              placeholderClass="categoryPage__searchPlaceholder"
            />
          </View>
        </View>
      </View>

      <View className="categoryPage__scope">
        <CatalogScope
          scope={scope}
          games={games}
          onChange={(v) => {
            choose(v);
            setActiveCategoryKey("");
          }}
        />
      </View>
      <View className="categoryPage__body">
        <View className="categoryPage__side">
          <ScrollView scrollY className="categoryPage__sideScroll">
            {categories.map((c) => {
              const isActive = c.key === activeCategoryKey;
              return (
                <View
                  key={c.key}
                  className={`categoryPage__sideItem ${isActive ? "categoryPage__sideItem--active" : ""}`}
                  onClick={() => setActiveCategoryKey(c.key)}
                  aria-label={`切换分类：${c.label}`}
                >
                  <Text className="categoryPage__sideLabel">{c.label}</Text>
                </View>
              );
            })}
          </ScrollView>
        </View>

        <ScrollView
          onScrollToLower={batch.next}
          lowerThreshold={180}
          className="categoryPage__content"
          scrollY
          enhanced
          showScrollbar={false}
        >
          <View className="categoryPage__contentHeader">
            <Text className="categoryPage__contentTitle">{activeCategory?.subtitle ?? "服务"}</Text>
            <View className="flow-links">
              {["综合", "销量", "价格↑", "价格↓"].map((k) => (
                <Text key={k} className={sort === k ? "flow-active" : ""} onClick={() => sortBy(k)}>
                  {k}
                </Text>
              ))}
            </View>
          </View>

          <View className="categoryPage__grid">
            {visibleServices.slice(0, batch.size).map((service) => (
              <View key={service.id} className="categoryPage__card">
                {process.env.TARO_ENV === "h5" && !service.image ? (
                  <View className="flow-cover catalogFallback" onClick={() => handleBuy(service)}>
                    <Text>{service.gameName || service.title}</Text>
                  </View>
                ) : (
                  <Image
                    className="flow-cover"
                    mode="aspectFill"
                    src={service.image}
                    lazyLoad
                    onClick={() => handleBuy(service)}
                  />
                )}
                <View className="categoryPage__cardTop">
                  <Text className="flow-old">{service.old}</Text>
                  <Text className="categoryPage__sold">{service.soldText}</Text>
                </View>

                <Text className="catalogPath">
                  {[platformLabel(service.gamePlatform), service.gameName]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <Text className="categoryPage__cardTitle">{service.title}</Text>
                <Text className="categoryPage__cardDesc">{service.desc}</Text>

                <View className="categoryPage__cardBottom">
                  <View className="categoryPage__priceBlock">
                    <Text className="categoryPage__price">{service.priceText}</Text>
                  </View>
                  <View className="categoryPage__buyBtn" onClick={() => handleBuy(service)}>
                    <Text className="categoryPage__buyBtnText">
                      {service.soldOut ? "已售罄" : "查看服务"}
                    </Text>
                  </View>
                </View>
              </View>
            ))}

            {batch.footer}
            {visibleServices.length === 0 && status === "loading" ? (
              <ListSkeleton grid={false} />
            ) : visibleServices.length === 0 ? (
              <View className="categoryPage__empty">
                <Text
                  className="categoryPage__emptyText"
                  onClick={() => {
                    if (status === "error") refresh((n) => n + 1);
                  }}
                >
                  {status === "error"
                    ? "加载失败，点击重试"
                    : status === "loading"
                      ? "加载中…"
                      : "暂无匹配服务，换个关键词试试"}
                </Text>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </View>

      <ContactSupportFab from="category" role={role} />
    </View>
  );
};

export default CategoryPage;
