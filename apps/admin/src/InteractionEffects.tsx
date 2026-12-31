import { useEffect } from "react";

// 统一监听，弹窗里的按钮也能收到反馈；不拦截点击，不改变按钮的焦点和提交行为。
export function InteractionEffects() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let current: HTMLElement | null = null;
    let timeout = 0;
    function clear() {
      window.clearTimeout(timeout);
      current?.remove();
      current = null;
    }
    function release() {
      if (!current || current.dataset.released) return;
      const layer = current;
      layer.dataset.released = "true";
      window.clearTimeout(timeout);
      // 短按也保留一瞬高光。长按时，松手再散开，避免多个光斑叠加。
      const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 340,
        easing: "cubic-bezier(.3,0,.35,1)",
        fill: "forwards"
      });
      fade.onfinish = () => {
        if (current === layer) clear();
      };
      timeout = window.setTimeout(clear, 480);
    }
    function ripple(event: MouseEvent) {
      if (reduced.matches || !(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLElement>(
        "button:not(.ant-switch), .ld-link, .ant-tabs-tab, .ant-pagination-item"
      );
      if (
        !button ||
        button.closest(
          ':disabled, [aria-disabled="true"], .ant-btn-loading, .ant-tabs-tab-disabled'
        )
      )
        return;
      clear();
      const box = button.getBoundingClientRect();
      if (!box.width || !box.height) return;

      // 键盘触发时没有点击坐标，从中心扩散。按尺寸调整光斑，宽卡片限制最大扩散范围。
      const x = event.type === "pointerdown" ? event.clientX - box.left : box.width / 2;
      const y = event.type === "pointerdown" ? event.clientY - box.top : box.height / 2;
      const radius = Math.min(
        230,
        1.28 * Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y))
      );

      // 独立裁剪层避免改动 Ant 按钮内部结构，滚动或调整窗口时立刻清掉。
      const layer = document.createElement("div");
      layer.className = "ld-ripple";
      layer.setAttribute("aria-hidden", "true");
      Object.assign(layer.style, {
        left: box.left + "px",
        top: box.top + "px",
        width: box.width + "px",
        height: box.height + "px",
        borderRadius: getComputedStyle(button).borderRadius
      });
      const wave = document.createElement("i");
      Object.assign(wave.style, {
        left: x - radius + "px",
        top: y - radius + "px",
        width: 2 * radius + "px",
        height: 2 * radius + "px"
      });
      if (
        button.matches(
          ".ant-btn-primary, .ld-link, .ld-queue-tile, .ld-texture, .ant-tabs-tab-active, .ant-pagination-item-active"
        )
      )
        layer.classList.add("ld-ripple-light");
      layer.append(wave);
      current = layer;
      document.body.append(layer);
      wave.animate(
        [
          { transform: "scale(.09)", opacity: 0.5 },
          { transform: "scale(1)", opacity: 1 }
        ],
        {
          duration: 520,
          easing: "cubic-bezier(.17,.8,.24,1)"
        }
      );
      if (event.type === "click") release();
      else timeout = window.setTimeout(release, 950);
    }
    function press(event: PointerEvent) {
      if (event.button === 0 && event.isPrimary) ripple(event);
    }
    function activate(event: MouseEvent) {
      if (!event.detail) ripple(event);
    }
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", clear, true);
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("click", activate, true);
    document.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    reduced.addEventListener("change", clear);
    return () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", clear, true);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("click", activate, true);
      document.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
      reduced.removeEventListener("change", clear);
      clear();
    };
  }, []);
  return null;
}
