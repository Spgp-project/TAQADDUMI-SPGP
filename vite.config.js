import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run dev`    -> development server at http://localhost:5173 (reloads on save). Requests to /api go
//                     on to SPGP's server, if it runs (`npm run server` in a second window); otherwise the
//                     page uses its built-in demo accounts.
// `npm run build`  -> dist/index.html: one self-contained file (scripts and styles inlined) that opens by
//                     double-click, with no server. SPGP's server hands out the same file.
const MARKER = '<meta name="spgp-server" content="1" />'; // as in server/app.js: "ask /api for the data"
const marker = { name: "spgp-server-marker", apply: "serve", transformIndexHtml: (html) => html.replace("<head>", `<head>\n    ${MARKER}`) };

export default defineConfig({
  plugins: [react(), viteSingleFile(), marker],
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  build: { target: "es2018", cssCodeSplit: false, assetsInlineLimit: 100000000 },
  server: { proxy: { "/api": { target: `http://127.0.0.1:${process.env.PORT || 3001}` } } },
});
