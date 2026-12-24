import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const configDir = path.dirname(fileURLToPath(import.meta.url));

function resolveOperatorToken(): string | undefined {
  const envToken = process.env.LEDGERLOCK_OPERATOR_TOKEN?.trim();
  if (envToken) return envToken;
  const candidates = [
    path.resolve(process.cwd(), "../runtime/.tokens.json"),
    path.resolve(process.cwd(), "runtime/.tokens.json"),
    path.resolve(configDir, "../runtime/.tokens.json"),
  ];
  for (const tokenFile of candidates) {
    try {
      if (fs.existsSync(tokenFile)) {
        const parsed = JSON.parse(fs.readFileSync(tokenFile, "utf-8")) as {
          operator_token?: string;
        };
        if (parsed.operator_token?.trim()) {
          return parsed.operator_token.trim();
        }
      }
    } catch {
      // Ignore transient read/parse errors while runtime/.tokens.json is being written.
    }
  }
  return undefined;
}

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8105",
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq) => {
            const token = resolveOperatorToken();
            if (token) {
              proxyReq.setHeader("X-Operator-Token", token);
            }
          });
        },
      },
    },
  },
});
