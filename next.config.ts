import type { NextConfig } from "next";

const chromiumTrace = [
  "./node_modules/@sparticuz/chromium/**/*",
  "./node_modules/@fontsource/noto-sans/files/*",
  "./node_modules/@fontsource/noto-naskh-arabic/files/*",
];

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: "security",
  },
  serverExternalPackages: ["puppeteer", "puppeteer-core", "@sparticuz/chromium"],
  outputFileTracingIncludes: {
    "/api/attempts/submit/route": chromiumTrace,
    "/api/cron/email-worker/route": chromiumTrace,
    "/api/questionnaire-pdf/route": chromiumTrace,
    "/api/brief-pdf/route": chromiumTrace,
    "/api/staff/submissions/[id]/pdf/route": chromiumTrace,
    "/api/staff/submissions/[id]/proposal/route": chromiumTrace,
    "/api/staff/submissions/[id]/revisions/[revisionId]/approve/route": chromiumTrace,
    "/api/staff/submissions/[id]/revisions/[revisionId]/pdf/route": chromiumTrace,
  },
  cacheComponents: true,
  partialPrefetching: true,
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
