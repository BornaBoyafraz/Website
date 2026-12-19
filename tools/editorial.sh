#!/bin/bash
# Remakes public/editorial: the portfolio of bornaba.com as plain files, for the display of the MacBook on the desk.
#
#   tools/editorial.sh [folder of the site]     (../Website-Editorial unless told otherwise)
#
# The folder is only read. A copy of it is built in a temporary place (the fonts come from Google and the
# projects from GitHub, as in any build of it), and only what the page needs is kept.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
site="$(cd "${1:-$here/../Website-Editorial}" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Copying $site"
# (its public folder stays behind: the page draws its own covers, and its icon is this site's too)
for part in app components lib package.json postcss.config.js tailwind.config.ts tsconfig.json; do
  cp -R "$site/$part" "$work/"
done
cp -Rc "$site/node_modules" "$work/" 2>/dev/null || cp -R "$site/node_modules" "$work/"
cp "$here/app/assets/borna.webp" "$work/app/assets/"
node "$here/tools/editorial.mjs" "$work"

echo "Building"
(cd "$work" && NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_BUILT="$(date +%s)000" node node_modules/next/dist/bin/next build)

if grep -q "Failed to load projects from GitHub" "$work/out/index.html"; then
  echo "GitHub did not answer, so its projects would be missing. public/editorial is as it was; try again later." >&2
  exit 1
fi

rm -rf "$here/public/editorial"
mkdir -p "$here/public/editorial"
cp -R "$work/out/index.html" "$work/out/_next" "$here/public/editorial/"
echo "Done: public/editorial, $(du -sh "$here/public/editorial" | cut -f1 | tr -d ' ')"
