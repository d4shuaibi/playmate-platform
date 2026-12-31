import { useEffect } from "react";

// H5 的横向 ScrollView 支持手指滑动和触控板，桌面微信还需要鼠标按住拖动。
const tabBars = ".userHome__tabsScroll, .ordersPage__tabs, .ordersWorker__tabs";

export function useTabDrag() {
  useEffect(() => {
    if (process.env.TARO_ENV !== "h5") return;
    let start: { bar: HTMLElement; id: number; x: number; left: number } | undefined;
    let dragging = false;

    // Taro 会缓存页面，按下时从事件目标找到当前可见的分类栏。
    function down(event: PointerEvent) {
      if (!event.isPrimary) return;
      dragging = false;
      start = undefined;
      if (event.pointerType !== "mouse" || event.button !== 0 || !(event.target instanceof Element))
        return;
      const bar = event.target.closest<HTMLElement>(tabBars);
      if (!bar || bar.scrollWidth <= bar.clientWidth) return;
      start = { bar, id: event.pointerId, x: event.clientX, left: bar.scrollLeft };
    }
    function move(event: PointerEvent) {
      if (!start || event.pointerId !== start.id || !(event.buttons & 1)) return;
      const dx = event.clientX - start.x;
      if (!dragging) {
        // 轻微晃动仍是点击。确定拖动后才捕获指针，保留原标签的点击目标。
        if (Math.abs(dx) < 5) return;
        dragging = true;
        start.bar.setPointerCapture(event.pointerId);
      }
      start.bar.scrollLeft = start.left - dx;
    }
    function end(event: PointerEvent) {
      if (start?.id === event.pointerId) start = undefined;
    }
    function click(event: MouseEvent) {
      if (
        !dragging ||
        !event.detail ||
        !(event.target instanceof Element) ||
        !event.target.closest(tabBars)
      )
        return;
      dragging = false;
      event.preventDefault();
      event.stopPropagation();
    }
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", end, true);
    document.addEventListener("pointercancel", end, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", end, true);
      document.removeEventListener("pointercancel", end, true);
      document.removeEventListener("click", click, true);
    };
  }, []);
}
