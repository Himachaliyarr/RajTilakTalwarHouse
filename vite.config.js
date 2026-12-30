import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
export default {
  root: "client",
  esbuild: { jsx: "automatic" },
  css: {
    postcss: {
      plugins: [tailwindcss("./tailwind.config.cjs"), autoprefixer()],
    },
  },
};
