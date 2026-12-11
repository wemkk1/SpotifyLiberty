import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "..", "test-assets");
fs.mkdirSync(outDir, { recursive: true });

function writeSineWav(filePath, durationSec, freqHz, sampleRate = 44100) {
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const env = Math.min(1, i / 2000, (numSamples - i) / 2000);
    const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.25 * env;
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

writeSineWav(path.join(outDir, "sample-replacement-440hz.wav"), 4.0, 440);
writeSineWav(path.join(outDir, "sample-library-523hz.wav"), 3.0, 523.25);
console.log(`Generated test audio files in ${outDir}`);
