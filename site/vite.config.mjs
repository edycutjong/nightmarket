// Landing page + pitch deck (static, no framework). Separate from the Devvit app's vite.config.ts.
//   npm run site:build   → dist-site/      npm run site:preview → http://localhost:4321/
import { defineConfig } from "vite";
import { resolve } from "node:path";

const root = import.meta.dirname;

export default defineConfig({
  root,
  base: "/", // served at the root of https://nightmarket.edycu.dev/
  publicDir: resolve(root, "public"),
  build: {
    outDir: resolve(root, "../dist-site"),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: { input: { main: resolve(root, "index.html"), deck: resolve(root, "deck/index.html"), terms: resolve(root, "terms/index.html"), privacy: resolve(root, "privacy/index.html"), judge: resolve(root, "judge/index.html") } },
  },
  preview: { port: 4321, strictPort: true },
});
