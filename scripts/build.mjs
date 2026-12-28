import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

const { version } = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));

fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(rootDir, "src", "spotify-liberty", "index.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120", "es2022"],
  outfile: path.join(distDir, "spotify-liberty.js"),
  banner: {
    js: `/* SpotifyLiberty v${version} | MIT License | Spicetify Extension */`,
  },
  minify: false,
  sourcemap: false,
});

const stat = fs.statSync(path.join(distDir, "spotify-liberty.js"));
console.log(`Built dist/spotify-liberty.js (${(stat.size / 1024).toFixed(1)} KB)`);
