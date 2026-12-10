import type { NextConfig } from "next";

// The browser only talks to this app; /api/* is passed through to the Express API,
// so the session cookie stays first-party and no CORS setup is needed.
const apiUrl = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  output: "standalone",
  poweredByHeader: false,
  experimental: {
    // Next buffers proxied request bodies and cuts them at 10 MB by default, which broke larger uploads.
    // Keep this above the API's MAX_UPLOAD_MB (25 MB).
    proxyClientMaxBodySize: "30mb",
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
