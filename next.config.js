const { createHash } = require("crypto");
const { existsSync, readdirSync, readFileSync } = require("fs");
const { join } = require("path");

/** A short name for what is in public/scene just now: every address of a scene file carries it (components/scene/files.ts) */
function sceneVersion(root = join(__dirname, "public/scene")) {
  // (while working on the site the files change under the same page; and a server without them has it built in)
  if (process.env.NODE_ENV !== "production" || !existsSync(root)) return "";
  const hash = createHash("sha256");
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith(".")) continue;
      const at = join(dir, entry.name);
      if (entry.isDirectory()) walk(at);
      else hash.update(at.slice(root.length)).update(readFileSync(at));
    }
  };
  walk(root);
  return hash.digest("hex").slice(0, 10);
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { SCENE_VERSION: sceneVersion() },
  // the website on the MacBook: plain files in public/editorial, made by tools/editorial.sh
  async rewrites() {
    return [{ source: "/editorial", destination: "/editorial/index.html" }];
  },
  async headers() {
    // their addresses change with their contents, so a browser never has to ask again
    const forGood = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
    return [
      { source: "/editorial/_next/static/:path*", headers: forGood },
      { source: "/scene/:path*", has: [{ type: "query", key: "v" }], headers: forGood },
    ];
  },
};

module.exports = nextConfig;
