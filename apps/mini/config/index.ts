import type { UserConfigExport } from "@tarojs/cli";

// NOTE: `@tarojs/cli` 的类型在部分版本下会把 compiler 泛型收窄到 webpack5，
// 但运行时 Taro 4 支持 `compiler: "vite"`。这里保持与 `config/dev.ts` 一致的写法避免误报。
const h5 = process.env.TARO_ENV === "h5";
const api = "https://api-368798-12-1425509748.sh.run.tcloudbase.com";
const config = {
  projectName: "playmate-mini",
  date: "2026-04-08",
  designWidth: 375,
  deviceRatio: {
    375: 2
  },
  sourceRoot: "src",
  outputRoot: h5 ? "dist-h5" : "dist",
  plugins: [
    "@tarojs/plugin-framework-react",
    h5 ? "@tarojs/plugin-platform-h5" : "@tarojs/plugin-platform-weapp"
  ],
  compiler: "vite",
  framework: "react",
  defineConstants: {
    __APP_ENV__: JSON.stringify(
      process.env.NODE_ENV === "production" ? "production" : "development"
    ),
    __API_BASE_URL__: JSON.stringify(h5 ? "" : api),
    __CLOUD_ENV_ID__: JSON.stringify("prod-d8gj7o7j36886a3ef"),
    __CLOUD_SERVICE_NAME__: JSON.stringify("api")
  },
  mini: {},
  h5: {
    router: { mode: "hash" },
    devServer: {
      host: "127.0.0.1",
      open: false,
      proxy: { "/api": { target: api, changeOrigin: true } }
    }
  }
} as unknown as UserConfigExport;

export default config;
