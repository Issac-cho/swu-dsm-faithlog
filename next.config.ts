import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    // Public build identifier only. Never expose the rest of the environment.
    NEXT_PUBLIC_FAITHLOG_DEPLOYMENT_ID: /^(dpl_[A-Za-z0-9]{1,80}|[0-9a-f]{7,40})$/i.test(process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || '')
      ? (process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA)! : 'unknown',
  },
};

export default nextConfig;
