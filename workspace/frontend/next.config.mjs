/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  ...(process.env.NEXT_DEV_ALLOWED_ORIGIN && {
    allowedDevOrigins: [process.env.NEXT_DEV_ALLOWED_ORIGIN],
  }),
  images: { unoptimized: true },
  async rewrites() {
    const target = process.env.WORKSPACE_DEV_API_TARGET || 'http://127.0.0.1:8000';
    return [
      {
        source: '/v1/:path*',
        destination: `${target}/v1/:path*`,
      },
      {
        source: '/mcp',
        destination: `${target}/mcp`,
      },
      {
        source: '/mcp/:path*',
        destination: `${target}/mcp/:path*`,
      },
      {
        source: '/health',
        destination: `${target}/health`,
      },
    ];
  },
};

export default nextConfig;
