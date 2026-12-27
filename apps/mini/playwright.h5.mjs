import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4191";
export default defineConfig({
  testDir: "tests/h5",
  workers: 1,
  use: {
    baseURL,
    channel: process.env.H5_BROWSER || (process.platform === "win32" ? "msedge" : undefined),
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true
  },
  webServer: {
    command: "node scripts/preview-h5.mjs",
    env: { H5_PORT: "4191" },
    url: baseURL
  }
});
