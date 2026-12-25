const fs = require("node:fs");
const path = require("node:path");

// DevTools may miss file replacements while Taro recreates dist.
// Emit in-place writes for the matching page assets after all build steps.
for (const ext of ["wxss", "js"]) {
  const file = path.join(__dirname, "../dist/pages/home-user/index." + ext);
  if (!fs.statSync(file).size) throw new Error("Empty home asset: " + file);
  fs.appendFileSync(file, "\n");
}
