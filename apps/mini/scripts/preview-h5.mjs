import { preview } from "vite";
import { existsSync } from "node:fs";

if (!existsSync("dist-h5/index.html")) throw Error("请先运行 pnpm build:h5");
const server = await preview({
  configFile: false,
  build: { outDir: "dist-h5" },
  plugins: [{
    name: "public-preview",
    configurePreviewServer({ middlewares }) {
      middlewares.use((req, res, next) => {
        if (!req.url.startsWith("/api/")) return next();
        if (req.method !== "GET" || !/^\/api\/(mini|files\/cos)\//.test(req.url)) {
          res.writeHead(403);
          return res.end("Preview is read-only");
        }
        delete req.headers.authorization;
        delete req.headers.cookie;
        next();
      });
    }
  }],
  preview: {
    host: "127.0.0.1",
    port: Number(process.env.H5_PORT || 4173),
    strictPort: true,
    proxy: {
      "/api/": {
        target: "https://api-368798-12-1425509748.sh.run.tcloudbase.com",
        changeOrigin: true
      }
    }
  }
});
server.printUrls();
