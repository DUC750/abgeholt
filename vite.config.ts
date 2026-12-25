import { paraglideVitePlugin } from "@inlang/paraglide-js";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { version } from "./package.json";

export default defineConfig({
  // Version in der Seitenleiste und unter Einstellungen
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Die Demo (VITE_DEMO=1) liegt unter speicherstadt.org/abgeholt/demo/: Pfade relativ zur Seite
  base: process.env.VITE_DEMO === "1" ? "./" : "/",
  plugins: [
    // Texte auf Deutsch und Englisch (messages/*.json); Sprache aus localStorage, sonst vom Browser
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/ui/paraglide",
      strategy: ["localStorage", "preferredLanguage", "baseLocale"],
    }),
    solid(),
    tailwindcss(),
  ],
  // Im Entwicklungsserver geht die API an den Bun-Server (bun run dev:server). Der Host bleibt der des
  // Entwicklungsservers, damit der Server ihn mit dem Origin vergleichen kann (localGuard)
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:4317", changeOrigin: false } },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
