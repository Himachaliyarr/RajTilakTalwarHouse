import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import { resolve } from "node:path";
export default {
  root: "client",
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
};
