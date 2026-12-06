import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  server: {
    host: "127.0.0.1",
    port: 5192,
    strictPort: true,
    fs: { allow: [".."] },
    hmr: false,
  },
  plugins: [vue()],
});
