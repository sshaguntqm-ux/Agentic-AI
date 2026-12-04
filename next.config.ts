import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // mysql2 is a Node library and must stay out of the bundle.
  serverExternalPackages: ["mysql2"],
  turbopack: {
    root: import.meta.dirname,
  },
};

export default nextConfig;
