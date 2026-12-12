/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export', // fully static site in ./out
  images: { unoptimized: true },
  reactStrictMode: true,
  trailingSlash: true,
};

export default nextConfig;
