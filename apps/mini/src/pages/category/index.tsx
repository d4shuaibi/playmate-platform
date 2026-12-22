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
  peekMiniProducts
} from "../../services/products";
import { consumeCategoryTabIntent } from "../../utils/tab-nav";
import { useTabBarSync } from "../../hooks/useTabBarSync";

type ServiceCategory = { key: string; label: string; subtitle: string };
type ServiceCard = {
  id: string;
  categoryKey: string;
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
    title: item.name,
    desc: item.descriptionLines?.[0] ?? "",
    priceText: `¥${item.price.toFixed(2)}`,
    image: item.heroImages?.[0] || item.imageUrl,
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
  const seededCategories = (() => {
    const cached = peekMiniProductCategories();
    return cached ? toServiceCategories(cached) : [];
  })();
  const categoriesRef = useRef<ServiceCategory[]>(seededCategories);
  const pendingCategoryRef = useRef("");
  const [categories, setCategories] = useState<ServiceCategory[]>(seededCategories);
  const [services, setServices] = useState<ServiceCard[]>(() => {
    const cached = peekMiniProducts();
    return cached ? toServiceCards(cached) : [];
  });
  const [activeCategoryKey, setActiveCategoryKey] = useState<string>("");
  const [keyword, setKeyword] = useState("");
  const [listReady, setListReady] = useState(() => peekMiniProducts() != null);

  useEffect(() => {
    void (async () => {
      try {
        const cats = await fetchMiniProductCategories();
        const nextCats = toServiceCategories(cats);
        setCategories(nextCats);
        categoriesRef.current = nextCats;
        const routeParams = Taro.getCurrentInstance().router?.params ?? {};
        const routeCat = String(pendingCategoryRef.current || routeParams.categoryId || "").trim();
        const routeKw = String(routeParams.keyword ?? "").trim();
        let nextActive = nextCats[0]?.key ?? "";
        if (routeCat && nextCats.some((c) => c.key === routeCat)) {
          nextActive = routeCat;
        }
        if (nextActive) {
          setActiveCategoryKey(nextActive);
        }
        if (routeKw) {
          setKeyword(routeKw);
        }
      } catch (error) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载分类失败",
          icon: "none"
        });
      }
    })();
  }, []);

  useDidShow(() => {
    const intent = consumeCategoryTabIntent();
    const routeParams = Taro.getCurrentInstance().router?.params ?? {};
    if (intent) {
      setKeyword(String(intent.keyword ?? "").trim());
      const nextCat = String(intent.categoryId ?? "").trim();
      pendingCategoryRef.current = nextCat;
      const list = categoriesRef.current;
      if (!nextCat) {
        setActiveCategoryKey(list[0]?.key ?? "");
      } else if (list.some((c) => c.key === nextCat)) {
        setActiveCategoryKey(nextCat);
      }
      sortBy(intent.sort === "sales" ? "销量" : "综合");
      return;
    }
    if (routeParams.keyword !== undefined) {
      setKeyword(String(routeParams.keyword ?? "").trim());
    }
    const routeCat = String(routeParams.categoryId ?? "").trim();
    if (routeCat) {
      pendingCategoryRef.current = routeCat;
      const list = categoriesRef.current;
      if (list.some((c) => c.key === routeCat)) {
        setActiveCategoryKey(routeCat);
      }
    }
    if (routeParams.sort === "sales") {
      sortBy("销量");
    }
  });

  useEffect(() => {
    categoriesRef.current = categories;
  }, [categories]);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const items = await fetchMiniProducts({
          keyword,
          categoryId: activeCategoryKey || undefined
        });
        if (!current) return;
        setServices(toServiceCards(items));
        setListReady(true);
      } catch (error) {
        if (!current) return;
        setListReady(true);
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载商品失败",
          icon: "none"
        });
      }
    })();
    return () => {
      current = false;
    };
  }, [activeCategoryKey, keyword]);

  const activeCategory = useMemo(
    () => categories.find((c) => c.key === activeCategoryKey) ?? categories[0],
    [activeCategoryKey, categories]
  );

  const visibleServices = useMemo(
    () =>
      [...services].sort((x, y) =>
        sort === "销量"
          ? y.sales - x.sales
          : sort === "价格↑"
            ? x.price - y.price
            : sort === "价格↓"
              ? y.price - x.price
              : 0
      ),
    [services, sort]
  );

  const handleBuy = (service: ServiceCard) => {
    void Taro.navigateTo({ url: `/pages/goods-detail/index?id=${encodeURIComponent(service.id)}` });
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

      <View className="categoryPage__body">
        <View className="categoryPage__side">
          <View className="categoryPage__sideScroll">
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
          </View>
        </View>

        <ScrollView className="categoryPage__content" scrollY enhanced showScrollbar={false}>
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
            {visibleServices.map((service) => (
              <View key={service.id} className="categoryPage__card">
                <Image
                  className="flow-cover"
                  mode="aspectFill"
                  src={service.image}
                  lazyLoad
                  onClick={() => handleBuy(service)}
                />
                <View className="categoryPage__cardTop">
                  <Text className="flow-old">{service.old}</Text>
                  <Text className="categoryPage__sold">{service.soldText}</Text>
                </View>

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

            {listReady && visibleServices.length === 0 ? (
              <View className="categoryPage__empty">
                <Text className="categoryPage__emptyText">暂无匹配服务，换个关键词试试</Text>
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
