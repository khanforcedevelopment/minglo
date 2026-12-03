import type { NextConfig } from 'next';

/** Static export served from a CDN. No server runtime, no user accounts, no dating features. */
const config: NextConfig = {
  output: 'export',
  reactStrictMode: true,
  poweredByHeader: false,
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ['@minglo/config'],
};

export default config;
