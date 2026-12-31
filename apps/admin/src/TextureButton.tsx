// Adapted from Cult UI Texture Button (accent): https://www.cult-ui.com/r/texture-button.json
// 只保留后台使用的强调样式，外层负责描边，内层负责按压反馈。
import { forwardRef, type ButtonHTMLAttributes } from "react";

export const TextureButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function TextureButton({ children, className = "", type = "button", ...props }, ref) {
    return (
      <button
        ref={ref}
        type={type}
        className={
          "ld-texture bg-origin-border rounded-[12px] border border-black/10 bg-gradient-to-b from-indigo-300/90 to-indigo-500 p-[1px] " +
          className
        }
        {...props}
      >
        <span className="flex h-full w-full items-center justify-center gap-2 rounded-[10px] bg-gradient-to-b from-indigo-400 to-indigo-600 px-4 py-2 text-sm text-white transition duration-300 ease-in-out hover:from-indigo-400/70 hover:to-indigo-600/70 active:from-indigo-400/80 active:to-indigo-600/80">
          {children}
        </span>
      </button>
    );
  }
);
