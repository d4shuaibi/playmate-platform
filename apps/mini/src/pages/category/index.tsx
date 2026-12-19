import { View, Text, ScrollView, Input, Image } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useEffect, useMemo, useRef, useState } from "react";
import "./index.scss";
import { BottomBar } from "../../components/bottom-bar/BottomBar";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import { getRole } from "../../utils/role";
import { fetchMiniProductCategories, fetchMiniProducts } from "../../services/products";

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

const CategoryPage = () => {
  const role = getRole();
  const [sort, sortBy] = useState(
    Taro.getCurrentInstance().router?.params.sort === "sales" ? "销量" : "综合"
  );
  const categoriesRef = useRef<ServiceCategory[]>([]);
  const [categories, setCategories] = useState<ServiceCategory[]>([]);
  const [services, setServices] = useState<ServiceCard[]>([]);
  const [activeCategoryKey, setActiveCategoryKey] = useState<string>("");
  const [keyword, setKeyword] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const cats = await fetchMiniProductCategories();
        const nextCats: ServiceCategory[] = cats.map((item) => ({
          key: item.id,
          label: item.name,
          subtitle: item.name
        }));
        nextCats.unshift({ key: "", label: "全部", subtitle: "全部服务" });
        setCategories(nextCats);
        categoriesRef.current = nextCats;
        const routeParams = Taro.getCurrentInstance().router?.params ?? {};
        const routeCat = String(routeParams.categoryId ?? "").trim();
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
    const routeParams = Taro.getCurrentInstance().router?.params ?? {};
    if (routeParams.keyword !== undefined) {
      setKeyword(String(routeParams.keyword ?? "").trim());
    }
    if (routeParams.categoryId !== undefined) {
      const routeCat = String(routeParams.categoryId ?? "").trim();
      const list = categoriesRef.current;
      if (routeCat && list.some((c) => c.key === routeCat)) {
        setActiveCategoryKey(routeCat);
      }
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
        setServices(
          items.map((item) => ({
            id: item.id,
            categoryKey: item.categoryId,
            title: item.name,
            desc: item.descriptionLines?.[0] ?? "",
            priceText: `¥${item.price.toFixed(2)}`,
            image: item.heroImages?.[0] || item.imageUrl,
            sales: item.sales,
            price: item.price,
            old:
              item.originPrice && item.originPrice > item.price
                ? "¥" + item.originPrice.toFixed(2)
                : "",
            soldOut: item.soldOut,
            soldText: "已售 " + item.sales
          }))
        );
      } catch (error) {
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

            {visibleServices.length === 0 ? (
              <View className="categoryPage__empty">
                <Text className="categoryPage__emptyText">暂无匹配服务，换个关键词试试</Text>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </View>

      <BottomBar role={role} activeKey="category" />
      <ContactSupportFab from="category" role={role} />
    </View>
  );
};

export default CategoryPage;
