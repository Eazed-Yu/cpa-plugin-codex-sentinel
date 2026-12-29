import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { viteSingleFile } from "vite-plugin-singlefile"

const devProxyTarget = process.env.CPA_DEV_ORIGIN

export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    sourcemap: false,
  },
  server: devProxyTarget
    ? {
        proxy: {
          "/v8": { target: devProxyTarget, changeOrigin: true },
          "/v0": { target: devProxyTarget, changeOrigin: true },
        },
      }
    : undefined,
})
