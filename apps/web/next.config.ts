import type { NextConfig } from "next";

const api = process.env.API_URL ?? "http://localhost:4000";

/**
 * Security headers on every page:
 *  - the app can't be shown inside another site's frame (clickjacking);
 *  - no MIME sniffing; referrer only to our own origin in full;
 *  - camera, microphone, location and payment APIs off;
 *  - HSTS only in production (HTTPS), so http://localhost keeps working.
 * A full Content-Security-Policy is left for the deploy (Next's inline scripts need nonces).
 */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const config: NextConfig = {
  // Don't announce the framework.
  poweredByHeader: false,
  transpilePackages: ["@aero/connectors", "@aero/permissions", "@aero/board", "@aero/notify", "@aero/ai"],
  // The service worker (push notifications) is never cached, so a fix reaches every phone at once.
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
  // Same-origin API: session cookies stay first-party and OAuth callbacks land on the app's domain.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
};

export default config;
