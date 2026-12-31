import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import { resolve } from "node:path";
import { loadEnv } from "vite";
import { assetGuard, publicOrigin } from "./scripts/public-assets.mjs";
export default ({ mode }) => ({
  root: "client",
  envPrefix: [],
  define: {
    "import.meta.env.VITE_API_BASE_URL": JSON.stringify(
      publicOrigin(
        loadEnv(mode, "client", "VITE_API_BASE_URL").VITE_API_BASE_URL,
      ),
    ),
  },
  plugins: [assetGuard()],
  server: {
    fs: {
      allow: [
        resolve("."),
        resolve("node_modules/@fontsource"),
      ],
    },
    proxy: {
      "/api": "http://127.0.0.1:5001",
    },
  },
  build: {
    rollupOptions: {
      input: {
        store: resolve("client/index.html"),
        admin: resolve("client/admin/index.html"),
      },
    },
  },
  esbuild: { jsx: "automatic" },
  css: {
    postcss: {
      plugins: [tailwindcss("./tailwind.config.cjs"), autoprefixer()],
    },
  },
});
