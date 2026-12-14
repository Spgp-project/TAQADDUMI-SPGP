import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run dev`    -> development server at http://localhost:5173 (reloads on save).
// `npm run build`  -> dist/index.html: one self-contained file (scripts and styles
//                     inlined) that opens by double-click, with no server.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  build: { target: "es2018", cssCodeSplit: false, assetsInlineLimit: 100000000 },
});
