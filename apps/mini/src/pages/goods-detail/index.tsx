import { LoginModal } from "../../components/login-modal/LoginModal";
import { officialConfig, inWechat } from "../../services/official";
import { browse, go, type Review } from "../../services/club";
import { catalogPath } from "../../utils/catalog-label";
import { View, Text, ScrollView, Swiper, SwiperItem, Image } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useEffect, useMemo, useState } from "react";
import "./index.scss";
import { fetchMiniProductDetail, productHeroImages } from "../../services/products";
import { navigateToPage } from "../../utils/tab-nav";
import { miniImageSrc } from "../../services/mini-me";
import { getToken } from "../../utils/session";
import { club, favorite, warn, type Product } from "../../services/club";

const GoodsDetailPage = () => {
  const [login, setLogin] = useState(false);
  const [canPay, enablePay] = useState(process.env.TARO_ENV !== "h5");
  useEffect(() => {
    if (inWechat())
      void officialConfig()
        .then((c) => enablePay(!!c.pay))
        .catch(() => enablePay(false));
  }, []);
  const router = useMemo(() => Taro.getCurrentInstance().router, []);
  const productId = String(router?.params?.id ?? "");
  const [info, show] = useState<{
      reviews: Review[];
      total: number;
      good: number;
      free: number;
      workers: { id: string; name: string }[];
    }>(),
    [expanded, expand] = useState(false);
  useEffect(() => {
    void browse<NonNullable<typeof info>>("product?id=" + encodeURIComponent(productId))
      .then(show)
      .catch(() => undefined);
  }, [productId]);
  const [currentSwiperIndex, setCurrentSwiperIndex] = useState(0);
  const [isFavorite, setIsFavorite] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<{
    rules: string;
    soldOut: boolean;
    heroImages: string[];
    priceText: string;
    originPriceText: string;
    stockText: string;
    title: string;
    titleAccent: string;
    badges: string[];
    serviceSpecs?: Record<string, string>;
    descriptionLines: string[];
    notices: Array<{ id: string; level: "warn" | "error" | "info"; text: string }>;
  } | null>(null);

  useEffect(() => {
    if (!productId) {
      return;
    }
    if (getToken())
      void club<Product[]>("products?id=" + encodeURIComponent(productId))
        .then((rows) => setIsFavorite(rows.length > 0))
        .catch(warn);
  }, [productId]);

  useEffect(() => {
    void (async () => {
      try {
        setLoading(true);
        const product = await fetchMiniProductDetail(productId);
        setDetail({
          rules: product.rules ?? "",
          soldOut: product.soldOut,
          heroImages: productHeroImages(product).map((url) => miniImageSrc(url)),
          priceText: `¥${product.price.toFixed(2)}`,
          originPriceText: product.originPrice ? `¥${product.originPrice.toFixed(2)}` : "",
          stockText: product.stockText || "",
          title: product.name,
          titleAccent: product.titleAccent || "",
          badges: [catalogPath(product), ...(product.badges ?? [])].filter(Boolean),
          serviceSpecs: product.serviceSpecs,
          descriptionLines: product.descriptionLines ?? [],
          notices: product.notices ?? []
        });
      } catch (error) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载商品失败",
          icon: "none"
        });
      } finally {
        setLoading(false);
      }
    })();
  }, [productId]);

  const handleToggleFavorite = () => {
    if (!productId) {
      return;
    }
    if (!getToken()) return warn(Error("请先登录"));
    void favorite("product", productId, !isFavorite)
      .then((nextFavorite) => {
        setIsFavorite(nextFavorite);
        void Taro.showToast({
          title: nextFavorite ? "已收藏" : "已取消收藏",
          icon: "none"
        });
      })
      .catch(warn);
  };

  const handleContactService = () => {
    void navigateToPage(
      `/pages/customer-service/index?from=goods-detail&id=${encodeURIComponent(productId)}`
    );
  };

  const handlePlaceOrder = async () => {
    if (process.env.TARO_ENV === "h5" && !getToken()) return setLogin(true);
    if (!canPay) return warn(Error("服务号收款暂未开放"));
    if (!getToken()) {
      void Taro.showToast({ title: "请先登录", icon: "none" });
      return;
    }
    if (!productId) {
      void Taro.showToast({ title: "缺少商品信息", icon: "none" });
      return;
    }
    if (!detail?.soldOut)
      void navigateToPage("/pages/checkout/index?id=" + encodeURIComponent(productId));
  };

  if (loading || !detail) {
    return (
      <View className="goodsDetail">
        {loading ? (
          <View className="flow-skeleton" />
        ) : (
          <View
            className="flow-action"
            onClick={() =>
              void Taro.redirectTo({
                url: "/pages/goods-detail/index?id=" + encodeURIComponent(productId)
              })
            }
          >
            商品加载失败，重试
          </View>
        )}
      </View>
    );
  }

  return (
    <View className="goodsDetail">
      <LoginModal visible={login} onClose={() => setLogin(false)} />
      <ScrollView className="goodsDetail__scroll" scrollY enhanced showScrollbar={false}>
        <View className="goodsDetail__hero">
          <View className="goodsDetail__collect">
            <View
              className={`goodsDetail__iconBtn ${isFavorite ? "goodsDetail__iconBtn--active" : ""}`}
              onClick={handleToggleFavorite}
              aria-label={isFavorite ? "取消收藏" : "收藏商品"}
            >
              <Text className="goodsDetail__iconBtnText">{isFavorite ? "★" : "☆"}</Text>
            </View>
          </View>
          {detail.heroImages.length > 0 && (
            <Swiper
              className="goodsDetail__heroSwiper"
              circular={detail.heroImages.length > 1}
              autoplay={detail.heroImages.length > 1}
              interval={4500}
              current={currentSwiperIndex}
              onChange={(event) => setCurrentSwiperIndex(event.detail.current)}
            >
              {detail.heroImages.map((imageUrl) => (
                <SwiperItem key={imageUrl}>
                  <Image className="goodsDetail__heroImage" src={imageUrl} mode="aspectFill" />
                </SwiperItem>
              ))}
            </Swiper>
          )}

          <View className="goodsDetail__heroMask" />
          <View className="goodsDetail__heroPrice">
            <View className="goodsDetail__priceRow">
              <Text className="goodsDetail__price">{detail.priceText}</Text>
              {detail.originPriceText ? (
                <Text className="goodsDetail__originPrice">{detail.originPriceText}</Text>
              ) : null}
              {detail.stockText ? (
                <View className="goodsDetail__stockChip">
                  <Text className="goodsDetail__stockChipText">{detail.stockText}</Text>
                </View>
              ) : null}
            </View>
            <View className="goodsDetail__dotRow">
              {detail.heroImages.map((item, index) => (
                <View
                  key={item}
                  className={`goodsDetail__dot ${index === currentSwiperIndex ? "goodsDetail__dot--active" : ""}`}
                />
              ))}
            </View>
          </View>
        </View>

        <View className="goodsDetail__content">
          <View className="goodsDetail__header">
            <Text className="goodsDetail__title">
              {detail.title}
              {detail.titleAccent ? (
                <Text className="goodsDetail__titleAccent">{detail.titleAccent}</Text>
              ) : null}
            </Text>
            <View className="goodsDetail__badgeRow">
              {detail.badges.map((badgeText, index) => (
                <View
                  key={badgeText}
                  className={`goodsDetail__badge ${index === 0 ? "goodsDetail__badge--signal" : ""} ${index === 3 ? "goodsDetail__badge--primary" : ""}`}
                >
                  {index === 0 ? <View className="goodsDetail__badgeDot" /> : null}
                  <Text className="goodsDetail__badgeText">{badgeText}</Text>
                </View>
              ))}
            </View>
          </View>

          <View className="goodsDetail__card goodsDetail__descCard">
            <Text className="goodsDetail__cardTitle">商品说明</Text>
            <View className="goodsDetail__descContent">
              {detail.descriptionLines.map((lineText) => (
                <Text key={lineText} className="goodsDetail__descText">
                  {lineText}
                </Text>
              ))}
            </View>
          </View>

          {info && (
            <View className="flow-card">
              <View className="flow-title">
                {info.free ? "空闲打手 " + info.free + " 人" : "暂无空闲打手，需等待安排"}
              </View>
              <View className="flow-copy">付款后确认接单 · 服务异常可联系平台 · 交付后验收</View>
              {info.workers.map((w) => (
                <View
                  className="flow-links"
                  key={w.id}
                  onClick={() => go("/pages/workers/index?id=" + encodeURIComponent(w.id))}
                >
                  {w.name}
                  <Text>查看主页 ›</Text>
                </View>
              ))}
              <View className="flow-title">
                真实评价 · {info.total}
                {info.total > 0
                  ? " 好评率 " + Math.round((info.good / info.total) * 100) + "%（4星及以上）"
                  : ""}
              </View>
              {info.reviews.slice(0, expanded ? 50 : 2).map((r, i) => (
                <View className="flow-copy" key={i}>
                  {"★".repeat(r.rating)} {r.review}
                </View>
              ))}
              {info.reviews.length > 2 && (
                <Text onClick={() => expand(!expanded)}>
                  {expanded ? "收起" : "展开最近 " + info.reviews.length + " 条"}
                </Text>
              )}
            </View>
          )}
          {Object.keys(detail.serviceSpecs ?? {}).length > 0 && (
            <View className="goodsDetail__card">
              <Text className="goodsDetail__sectionTitle">服务规格与保障</Text>
              {Object.entries(detail.serviceSpecs ?? {}).map(([key, value]) => (
                <View
                  key={key}
                  style={{
                    display: "flex",
                    gap: "14px",
                    marginTop: "12px",
                    fontSize: "14px",
                    lineHeight: 1.6
                  }}
                >
                  <Text style={{ color: "#cbb8f8", width: "92px", flexShrink: 0 }}>{key}</Text>
                  <Text style={{ flex: 1, wordBreak: "break-all" }}>{value}</Text>
                </View>
              ))}
            </View>
          )}
          <View className="goodsDetail__card goodsDetail__noticeCard">
            <View className="goodsDetail__sectionHeader">
              <Text className="goodsDetail__sectionTitle">下单须知</Text>
            </View>
            <View className="goodsDetail__noticeList">
              <View className="flow-copy">{detail.rules.split("\n").slice(0, 4).join("\n")}</View>
              {detail.notices.map((notice) => (
                <View key={notice.id} className="goodsDetail__noticeItem">
                  <View
                    className={`goodsDetail__noticeDot ${notice.level === "error" ? "goodsDetail__noticeDot--error" : "goodsDetail__noticeDot--info"}`}
                  />
                  <Text className="goodsDetail__noticeText">{notice.text}</Text>
                </View>
              ))}
            </View>
          </View>
        </View>
      </ScrollView>

      <View className="goodsDetail__footer">
        <View className="goodsDetail__footerRow">
          <View
            className="goodsDetail__smallBtn"
            onClick={handleContactService}
            aria-label="联系客服"
          >
            <Text className="goodsDetail__smallBtnText">🎧</Text>
          </View>
          <View className="goodsDetail__orderBtn" onClick={handlePlaceOrder} aria-label="下单">
            <Text className="goodsDetail__orderBtnText">
              {detail.soldOut ? "已售罄" : !canPay ? "暂未开放收款" : "立即下单"}
            </Text>
            <Text className="goodsDetail__orderBtnArrow">›</Text>
          </View>
        </View>
      </View>
    </View>
  );
};

export default GoodsDetailPage;
