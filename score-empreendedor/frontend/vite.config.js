import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      // The Node server mounts the API under /api itself (server/src/server.ts): no rewrite.
      "/api": "http://localhost:8010",
    },
  },
  test: {
    environment: "node",
  },
});
