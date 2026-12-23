#!/usr/bin/env bash
# Puts the website, its pictures and a browser build of the app into dist/site.
set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf dist/site
mkdir -p dist/site/images
pnpm exec vite build --base=./ --outDir dist/site/demo --emptyOutDir

# The demo opens on the office, not on the strip or the first-run steps.
sed -i.bak "s|<head>|<head><script>localStorage.setItem('ui', JSON.stringify({ mode: 'office', setupDone: true }))</script>|" dist/site/demo/index.html
rm dist/site/demo/index.html.bak

cp website/*.html website/*.css website/*.png dist/site/
cp docs/images/{building,conversation,needs-you,todo,strip}.png dist/site/images/
cp src-tauri/icons/64x64.png dist/site/icon.png
cp node_modules/@fontsource/jersey-15/files/jersey-15-latin-400-normal.woff2 dist/site/jersey-15.woff2
