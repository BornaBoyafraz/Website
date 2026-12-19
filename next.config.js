/** @type {import('next').NextConfig} */
const nextConfig = {
  // the website on the MacBook: plain files in public/editorial, made by tools/editorial.sh
  async rewrites() {
    return [{ source: "/editorial", destination: "/editorial/index.html" }];
  },
  async headers() {
    // their names change with their contents, so a browser never has to ask again
    return [{ source: "/editorial/_next/static/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }];
  },
};

module.exports = nextConfig;
