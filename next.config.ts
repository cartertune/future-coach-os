import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 and @xenova/transformers are native/heavy server-only deps.
  // Keep them external to the server bundle so Next doesn't try to bundle the
  // native binding or the ONNX runtime.
  serverExternalPackages: ["better-sqlite3", "@xenova/transformers"],
};

export default nextConfig;
