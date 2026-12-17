import path from "node:path";
import type { NextConfig } from "next";

const api = process.env.API_PROXY_TARGET ?? "http://localhost:4000";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  transpilePackages: ["@splitzy/shared"],
  skipTrailingSlashRedirect: true,
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  // In production the reverse proxy routes /api itself; this serves development and E2E.
  rewrites: async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }],
};

export default config;
