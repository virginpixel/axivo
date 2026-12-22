import type { NextConfig } from "next";

/**
 * The page policy is set per request in src/middleware.ts, because it names the
 * scripts of that one page. This one covers everything the middleware skips.
 */

const securityHeaders = [
  // SAMEORIGIN (not DENY) so first-party previews, such as the generated
  // handover/clearance PDFs, can be embedded; other origins still cannot frame us.
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  // Browsers ignore this over plain HTTP, so a LAN-only install is unaffected.
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Pictures are served as they are. The optimizer is a public endpoint that
  // decodes whatever it is given, and nothing here uses it.
  images: { unoptimized: true },
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["@node-rs/argon2", "pdfkit", "bullmq", "ioredis", "exceljs", "nodemailer"],
  experimental: {
    // Uploads pass the middleware on their way in; its own limit is lower.
    middlewareClientMaxBodySize: "30mb",
    serverActions: {
      // Public request forms support file uploads (SDS Doc 22); limit enforced
      // again in application code via configurable setting.
      bodySizeLimit: "25mb",
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
