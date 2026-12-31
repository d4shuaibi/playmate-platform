const { rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const output = join(__dirname, "dist-server");
if (process.argv[2] === "clean") rmSync(output, { recursive: true, force: true });
else if (process.argv[2] === "manifest") writeFileSync(join(output, "package.json"), JSON.stringify({ type: "commonjs" }));
else throw new Error("Expected clean or manifest");