const fs = require("fs");
const path = require("path");

const distDir = path.join(process.cwd(), "dist");
const appJsonPath = path.join(distDir, "app.json");
const WHITE = new Set(["#fff", "#ffffff", "white"]);

const run = () => {
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, "utf8"));
  const pages = Array.isArray(appJson.pages) ? appJson.pages : [];
  const missing = [];

  for (const page of pages) {
    const jsonPath = path.join(distDir, `${page}.json`);
    if (!fs.existsSync(jsonPath)) {
      missing.push(`${page} (missing json)`);
      continue;
    }
    const pageJson = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const bottom = String(pageJson.backgroundColorBottom ?? "").trim().toLowerCase();
    if (!bottom || WHITE.has(bottom)) {
      missing.push(page);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `[ensure-page-background] 以下页面缺少深色 backgroundColorBottom，跳转时底部会变白：\n${missing.join("\n")}`
    );
  }

  console.log("[ensure-page-background] all pages have dark backgroundColorBottom");
};

run();
