const fs = require("fs");
const path = require("path");

const distDir = path.join(process.cwd(), "dist");
const vendorsJsPath = path.join(distDir, "vendors.js");
const vendorsWxssPath = path.join(distDir, "vendors.wxss");
const SHIM_MARK = "playmate-vendors-shim";

const vendorsShim = `"use strict";
/* ${SHIM_MARK} */
const taro = require("./taro.js");

function toPx(value) {
  if (value == null || value === "") return undefined;
  return Number.isNaN(Number(value)) ? String(value) : value + "px";
}

function Icon(props) {
  const p = props || {};
  const size = toPx(p.size);
  const tag = !p.tag || p.tag === "i" ? "view" : p.tag;
  const style = Object.assign(
    {},
    size ? { width: size, height: size, fontSize: size } : {},
    p.color ? { color: p.color } : {},
    p.style
  );
  return taro.React.createElement(
    tag,
    {
      className: p.className,
      style: style,
      onClick: p.onClick
    },
    p.children
  );
}

Icon.displayName = "NutIcon";

const named = {
  Icon: Icon,
  IconFont: Icon,
  Notice: Icon,
  Search: Icon,
  Star: Icon,
  HeartFill: Icon,
  Service: Icon,
  default: Icon
};

const exported =
  typeof Proxy === "function"
    ? new Proxy(named, {
        get: function (target, prop) {
          if (prop in target) return target[prop];
          if (typeof prop === "string" && prop !== "__esModule") return Icon;
          return undefined;
        }
      })
    : named;

module.exports = exported;
`;

// Taro may move every page rule into common.wxss. DevTools can still
// request the old page stylesheet when refreshing an existing project.
const ensurePageStyles = () => {
  const config = path.join(distDir, "app.json");
  if (!fs.existsSync(config)) return;
  const { pages } = JSON.parse(fs.readFileSync(config, "utf8"));
  for (const page of pages) {
    const file = path.join(distDir, page + ".wxss");
    if (!fs.existsSync(path.join(distDir, page + ".wxml")) || fs.existsSync(file)) continue;
    fs.writeFileSync(file, "/* Page uses shared styles. */\n", { flag: "wx" });
    console.log("[ensure-page-styles] wrote " + page + ".wxss");
  }
};

const run = () => {
  if (!fs.existsSync(distDir)) {
    console.log("[ensure-vendors] skip: dist not found");
    return;
  }

  ensurePageStyles();

  const existing = fs.existsSync(vendorsJsPath) ? fs.readFileSync(vendorsJsPath, "utf8") : "";
  const isOurShim = existing.includes(SHIM_MARK) || existing.includes('Icon.displayName = "NutIcon"');
  const shouldWriteShim = !existing || isOurShim;

  if (shouldWriteShim) {
    fs.writeFileSync(vendorsJsPath, vendorsShim, "utf8");
    console.log("[ensure-vendors] wrote dist/vendors.js");
  } else {
    console.log("[ensure-vendors] keep existing dist/vendors.js");
  }

  if (!fs.existsSync(vendorsWxssPath)) {
    fs.writeFileSync(vendorsWxssPath, "/* vendors placeholder */\n", "utf8");
    console.log("[ensure-vendors] wrote dist/vendors.wxss");
  }
};

run();
