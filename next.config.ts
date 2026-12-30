import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  reactStrictMode:true, output:'export', trailingSlash:true,
  basePath:process.env.NETRA_PAGES==='1'?'/netra-ai':'',
  images:{unoptimized:true}
};
export default nextConfig;
