import type { NextConfig } from "next";

import { API_CSP } from "./lib/csp";

// Security headers (docs/09 §Application security baseline). Pages get a nonce-based CSP
// from proxy.ts; /api/* responses (JSON, PDF) get a deny-all CSP here (ADR-0025).
const config: NextConfig = {
  poweredByHeader: false,
  // The browser only talks to this origin; /api/* is proxied to the API at runtime by
  // app/api/[...path]/route.ts (ADR-0012).
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [{ key: "Content-Security-Policy", value: API_CSP }],
      },
      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default config;
