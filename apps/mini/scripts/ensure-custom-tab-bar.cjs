const fs = require("fs");
const path = require("path");

const srcDir = path.join(process.cwd(), "src", "custom-tab-bar");
const distDir = path.join(process.cwd(), "dist", "custom-tab-bar");
const required = ["index.js", "index.json", "index.wxml", "index.wxss"];

const run = () => {
  if (!fs.existsSync(srcDir)) {
    throw new Error("[ensure-custom-tab-bar] missing src/custom-tab-bar");
  }

  fs.mkdirSync(distDir, { recursive: true });
  for (const file of required) {
    const from = path.join(srcDir, file);
    if (!fs.existsSync(from)) {
      throw new Error(`[ensure-custom-tab-bar] missing ${file}`);
    }
    fs.copyFileSync(from, path.join(distDir, file));
  }

  const appJsonPath = path.join(process.cwd(), "dist", "app.json");
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, "utf8"));
  if (!appJson.tabBar || appJson.tabBar.custom !== true) {
    throw new Error("[ensure-custom-tab-bar] dist/app.json 未开启 custom tabBar");
  }

  console.log("[ensure-custom-tab-bar] copied native custom-tab-bar");
};

run();
