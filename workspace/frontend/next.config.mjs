/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  ...(process.env.NEXT_DEV_ALLOWED_ORIGIN && {
    allowedDevOrigins: [process.env.NEXT_DEV_ALLOWED_ORIGIN],
  }),
  // The only `next/image` sources are small static logos. Routing them
  // through `/_next/image` adds nothing but a failure point: when the
  // optimiser errors or runs out of quota the sidebar logo breaks and its
  // alt text spills into the brand block. Serve the files as-is.
  images: { unoptimized: true },
  async headers() {
    return [{
      source: '/invite/:token',
      headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
    }];
  },
  async rewrites() {
    return [
      {
        source: '/v1/:path*',
        destination: `${process.env.WORKSPACE_DEV_API_TARGET || 'http://127.0.0.1:8000'}/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
