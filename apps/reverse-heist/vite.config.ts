import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const SERVER_PORT = Number(process.env.HEIST_SERVER_PORT ?? 8787);

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/ws": { target: `ws://localhost:${SERVER_PORT}`, ws: true },
      "/api": { target: `http://localhost:${SERVER_PORT}` },
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 900,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
  },
});
