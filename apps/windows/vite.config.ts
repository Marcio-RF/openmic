import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // Keeps the output of `tauri dev` on screen.
  clearScreen: false,
  server: {
    // `devUrl` in tauri.conf.json expects exactly this address.
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    // WebView2 updates itself with Edge.
    target: "esnext",
  },
  test: { include: ["test/**/*.test.{ts,tsx}"] },
});
