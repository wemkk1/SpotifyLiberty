import { getCatalogTrack } from "./catalog";

// These URLs were compared byte-for-byte before adding a playback alternative.
const originals: Record<string, { original: string; alternate: string; sha256: string }> = {
  "51m5E7rP4xjwowN7aKSfQW": {
    original: "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/63607788.mp3",
    alternate: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/63607788",
    sha256: "3cbef7170418e826c05ba38c38be605bfee3eb7c3500695c340d276791069361",
  },
  "33OCMBzyKH1hOz6QikVZbx": {
    original: "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/83215345.mp3",
    alternate: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_04/refs/heads/main/tracks/83215345",
    sha256: "092456f078f13e869b0840aa794bba3ee7beba414236939414ad21ff11e02bcf",
  },
  "6xtySd0yC4119HzcGDpDX7": {
    original: "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/63607783.mp3",
    alternate: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/63607783",
    sha256: "5127775f1f839d9b2e92bce181843405ff6b303aa88cdfe3ca162939ac7362b1",
  },
};

export function getPlaybackAlternative(id: string | null, url: string): string | null {
  if (!id || !Object.hasOwn(originals, id)) return null;
  const entry = originals[id];
  if (entry.original !== url || getCatalogTrack(id)?.hash !== entry.sha256) return null;
  return entry.alternate;
}
