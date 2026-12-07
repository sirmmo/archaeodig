#!/bin/sh
# Assembles a build of ArchaeoDig into a folder (for the site, Wavedash and itch.io alike):
#   sh tools/assemble.sh <folder>
# the page, its code, the engine's modules, the game folder, the block textures, the world maps,
# the fonts and icons, and the achievements (their list and the openachievements library). The
# service worker is not copied: the site adds it (Pages workflow); the platforms do without.
set -e
cd "$(dirname "$0")/.."
out=${1:?usage: sh tools/assemble.sh <folder>}
mkdir -p "$out/vendor/openstrata" "$out/vendor/openachievements" "$out/vendor/three" "$out/data"
cp -r index.html style.css manifest.webmanifest achievements.json icons js game textures fonts "$out/"
cp -r data/world "$out/data/"
cp DATA.md LICENSE "$out/" 2>/dev/null || true
cp -r vendor/openstrata/src vendor/openstrata/LICENSE vendor/openstrata/VERSION "$out/vendor/openstrata/"
rm -f "$out/vendor/openstrata/src/node.js"
cp vendor/three/three.module.min.js vendor/three/LICENSE vendor/three/VERSION "$out/vendor/three/"
cp vendor/openachievements/openachievements.js vendor/openachievements/openachievements.wasm vendor/openachievements/LICENSE-MIT.txt vendor/openachievements/VERSION "$out/vendor/openachievements/"
rm -f "$out/icons/README.md"
