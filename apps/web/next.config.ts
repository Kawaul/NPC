import type { NextConfig } from "next";

const baseHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// Next.js injects inline bootstrap/streaming scripts (and KaTeX/editor styles
// use inline style attributes), so 'unsafe-inline' is required for scripts and
// styles. The policy still restricts every other source to self + Turnstile.
// Kept production-only so `next dev` hot reload / eval keeps working.
const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@npc/shared", "@npc/problem-format", "@npc/db"],
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  async headers() {
    const headers =
      process.env.NODE_ENV === "production"
        ? [...baseHeaders, { key: "Content-Security-Policy", value: contentSecurityPolicy }]
        : baseHeaders;
    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
