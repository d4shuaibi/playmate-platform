import type { UserConfigExport } from "@tarojs/cli";

const config = {
  logger: {
    quiet: false
  },
  compiler: {
    type: "vite",
    viteConfig: {
      build: {
        sourcemap: true
      }
    }
  },
  defineConstants: {}
} as unknown as UserConfigExport;

export default config;
