import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained server build (.next/standalone) so the production
  // image ships a minimal server.js + traced deps instead of the full
  // node_modules. NOTE: standalone tracing does NOT include the seed's runtime
  // data files (docs/source-assessment/data/*) or the drizzle migrations — the
  // Dockerfile copies those explicitly. See the deploy plan, U1/U2.
  output: "standalone",
  // better-sqlite3 and @xenova/transformers are native/heavy server-only deps.
  // Keep them external to the server bundle so Next doesn't try to bundle the
  // native binding or the ONNX runtime.
  serverExternalPackages: ["better-sqlite3", "@xenova/transformers"],
};

export default nextConfig;
