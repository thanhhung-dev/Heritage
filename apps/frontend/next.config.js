/** @type {import('next').NextConfig} */
const rawApiUrl = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api"
).replace(/\/+$/, "");

const nextConfig = {
  reactStrictMode: true,
  images: {
    // Google account avatars (Gmail) + GitHub fallback for OAuth users.
    domains: ["lh3.googleusercontent.com", "avatars.githubusercontent.com"],
  },
  async rewrites() {
    return [
      {
        source: "/api/proxy/:path*",
        destination: `${rawApiUrl}/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
