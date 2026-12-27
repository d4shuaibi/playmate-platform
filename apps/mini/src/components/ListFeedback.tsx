import { View } from "@tarojs/components";
import { useEffect, useState } from "react";
import { useReachBottom } from "@tarojs/taro";

// 筛选和排序在完整数据上执行。只限制挂载数量，同一列表刷新时保留展开进度。
export function useBatch(key: string, total: number, pageScroll = true) {
  const [state, set] = useState({ key, size: 16 });
  const size = state.key === key ? state.size : 16;
  const more = size < total;
  const next = () => {
    if (more) set({ key, size: size + 16 });
  };
  useReachBottom(() => {
    if (pageScroll) next();
  });
  return {
    size,
    next,
    footer: more ? (
      <View className="batchMore" onClick={next}>
        加载更多
      </View>
    ) : null
  };
}

export function ListSkeleton({ grid = false }: { grid?: boolean }) {
  const [visible, show] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => show(true), 140);
    return () => clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return (
    <View className={grid ? "listSkeleton listSkeleton--grid" : "listSkeleton"} aria-label="加载中">
      {[0, 1, 2, 3].map((i) => (
        <View className="listSkeleton__row" key={i}>
          <View className="listSkeleton__cover" />
          <View className="listSkeleton__copy">
            <View />
            <View />
          </View>
        </View>
      ))}
    </View>
  );
}
