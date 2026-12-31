import { useEffect, useRef } from "react";
import serviceIcon from "../../assets/font/ui-service.svg";
import { QueryParams } from "../../utils/query-params";
import { View, Text, Image } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { isUserTabPath, openAppPage } from "../../utils/tab-nav";
import "./contact-support.scss";

type ContactSupportFabProps = {
  /** 来源页标识，透传给客服页 */
  from: string;
  role?: string;
  bizId?: string;
};

export const ContactSupportFab = ({ from, role, bizId }: ContactSupportFabProps) => {
  const route = Taro.getCurrentInstance().router?.path ?? "";
  const sitsOnNativeTabBar = isUserTabPath(route);

  const fab = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);

  useEffect(() => {
    const node = fab.current;
    if (process.env.TARO_ENV !== "h5" || !node) return;
    let start: { id: number; x: number; y: number; left: number; top: number } | undefined;

    // 鼠标和触屏共用指针事件。指针移出圆球后仍继续接收拖动。
    function down(e: PointerEvent) {
      if (!e.isPrimary || e.button !== 0 || !node) return;
      const box = node.getBoundingClientRect();
      dragged.current = false;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, left: box.left, top: box.top };
      node.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      if (!start || start.id !== e.pointerId || !node) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      // 轻点时手指难免晃动几像素，超过阈值才算拖动。
      if (!dragged.current && Math.hypot(dx, dy) < 6) return;
      dragged.current = true;
      const frame = document.documentElement.getBoundingClientRect();
      // 宽屏下页面居中，横坐标要扣掉左边的留白。
      const x = Math.max(0, Math.min(frame.width - node.offsetWidth, start.left + dx - frame.left));
      const y = Math.max(0, Math.min(window.innerHeight - node.offsetHeight, start.top + dy));
      node.style.setProperty("--fab-x", (x / frame.width) * 100 + "%");
      node.style.setProperty("--fab-y", (y / window.innerHeight) * 100 + "%");
      node.classList.add("contactSupportFab--moved");
    }
    // 连续拖动再轻点时，移动浏览器可能不派发 click。触屏在抬手时处理，
    // 并忽略随后可能合成的 click，避免一次点击打开两层聊天页。
    function up(e: PointerEvent) {
      if (start?.id !== e.pointerId) return;
      if (e.pointerType === "touch" && !dragged.current) {
        handleClick();
        dragged.current = true;
      }
      start = undefined;
    }
    function end(e: PointerEvent) {
      if (start?.id === e.pointerId) start = undefined;
    }
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("lostpointercapture", end);
    return () => {
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("lostpointercapture", end);
    };
  }, [from, role, bizId]);

  const handleClick = () => {
    if (dragged.current) return;
    const query = new QueryParams();
    query.set("from", from);
    if (role) query.set("role", role);
    if (bizId) query.set("id", bizId);
    void openAppPage(`/pages/customer-service/index?${query.toString()}`);
  };

  return (
    <View
      ref={fab}
      className={`contactSupportFab ${sitsOnNativeTabBar ? "contactSupportFab--tab" : ""}`}
      onClick={handleClick}
      aria-label="联系客服"
    >
      <Image src={serviceIcon} mode="aspectFit" className="contactSupportFab__icon" />
      <Text className="contactSupportFab__text">客服</Text>
    </View>
  );
};
