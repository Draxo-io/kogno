import type { NextConfig } from "next";

// Only directives that cannot break Next's inline bootstrap scripts. A strict
// script-src would need per-request nonces. No form-action either: the OAuth
// consent and sign-in flows redirect to other origins (Google, MCP clients).
const contentSecurityPolicy = [
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // Notes record voice (microphone) and the place they were written (geolocation).
  { key: "Permissions-Policy", value: "geolocation=(self), microphone=(self), camera=()" },
];

const nextConfig: NextConfig = {
  // Produces a minimal self-contained build at .next/standalone — used by Dockerfile
  // to keep the production image small.
  output: "standalone",
  poweredByHeader: false,
  // VOZ-02: dictation uploads up to 25 MB of audio through the proxy (default 10 MB).
  experimental: { proxyClientMaxBodySize: "26mb" },
  // Stamped once per build into both the browser bundle and the server, so an
  // open tab can tell it is running code from an older deploy.
  env: { NEXT_PUBLIC_BUILD_ID: String(Date.now()) },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
