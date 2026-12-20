import { Image } from "@tarojs/components";
import type { CSSProperties } from "react";
import bellIcon from "../../assets/font/notification-bell.svg";

type AppIconFontProps = {
  name: string;
  className?: string;
  size?: string | number;
  color?: string;
  style?: CSSProperties;
};

const ICON_SRC: Record<string, string> = {
  notice: bellIcon
};

const toCssSize = (size?: string | number) => {
  if (size == null || size === "") return undefined;
  return typeof size === "number" ? `${size}px` : size;
};

export const AppIconFont = ({ name, className, size, style }: AppIconFontProps) => {
  const src = ICON_SRC[name];
  if (!src) return null;

  const cssSize = toCssSize(size);
  return (
    <Image
      className={className}
      src={src}
      mode="aspectFit"
      style={{
        ...(cssSize ? { width: cssSize, height: cssSize } : {}),
        ...style
      }}
    />
  );
};
