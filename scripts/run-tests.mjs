import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const testsDir = path.join(rootDir, "src", "tests");
const outDir = path.join(rootDir, ".test-dist");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const testFiles = fs
  .readdirSync(testsDir)
  .filter((f) => f.endsWith(".test.ts"))
  .map((f) => path.join(testsDir, f));

const builtFiles = [];
for (const file of testFiles) {
  const outFile = path.join(outDir, path.basename(file).replace(/\.ts$/, ".mjs"));
  await esbuild.build({
    entryPoints: [file],
    bundle: true,
    format: "esm",
    platform: "node",
    target: ["node20"],
    outfile: outFile,
  });
  builtFiles.push(outFile);
}

execFileSync(process.execPath, ["--test", ...builtFiles], {
  stdio: "inherit",
});
