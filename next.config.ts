import type { NextConfig } from "next";

const securityHeaders = [
  // Stop other sites from embedding UPLEVEL in an iframe (clickjacking).
  { key: "X-Frame-Options", value: "DENY" },
  // Stop browsers from guessing file types (important for uploaded files).
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=()" },
  // Browsers must use HTTPS for this site for two years (ignored over plain
  // HTTP, so local development is unaffected).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // Cache Components is deliberately OFF: almost every UPLEVEL page depends on
  // who is signed in, and per-user data must never be cached and shown to
  // someone else. Pages are rendered per request instead. See docs/adr/0007.
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
