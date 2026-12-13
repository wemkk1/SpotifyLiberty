import { getPlaybackAlternative } from "./playback-alternatives";
import { parseAudioTagsFromBuffer, inferMetaFromFileName, type ParsedAudioTags } from "./audio-tags";
import { validateHttpsAudioUrl } from "./parser";
import {
  getAvailableSourcesForRecord,
  selectAudioSourceVariant,
  type SelectedAudioSource,
} from "./quality";
import type { AudioQualityPreference, AudioSourceType, LibertyTrackRecord } from "./types";

const MEDIA_DB_NAME = "SpotifyLibertyMediaDB";
const MEDIA_DB_VERSION = 1;
const STORE_HANDLES = "file_handles";
const STORE_BLOBS = "audio_blobs";

export interface PickedAudioResult {
  sourceType: "local_handle" | "local_blob";
  mediaKey: string;
  fileName: string;
  mimeType: string;
  title: string;
  artist: string;
  coverDataUrl: string | null;
}

export interface SourceCheckResult {
  ok: boolean;
  message: string;
  needsPermission?: boolean;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openMediaDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_HANDLES)) {
          db.createObjectStore(STORE_HANDLES, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function makeMediaKey(): string {
  return `media_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

async function putInStore(storeName: string, value: Record<string, unknown>): Promise<void> {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getFromStore<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function deleteFromStore(storeName: string, key: string): Promise<void> {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function readTagsSafe(file: File): Promise<ParsedAudioTags> {
  try {
    // Read first 512 KB for ID3v2 / FLAC tags (and last 128 bytes for ID3v1 if needed)
    const headSlice = file.slice(0, Math.min(file.size, 512 * 1024));
    const headBuf = await headSlice.arrayBuffer();
    const headTags = parseAudioTagsFromBuffer(headBuf);
    if (headTags.title || headTags.artist || headTags.coverDataUrl) {
      return headTags;
    }
    if (file.size >= 128 && file.size > 512 * 1024) {
      const tailBuf = await file.slice(file.size - 128).arrayBuffer();
      return parseAudioTagsFromBuffer(tailBuf);
    }
    return headTags;
  } catch {
    return {};
  }
}

/**
 * Prompts the user to pick a local audio file.
 * Uses File System Access API (showOpenFilePicker) when available so the original file
 * stays on disk without duplicating bytes, and falls back to <input type="file"> + IndexedDB Blob.
 */
export async function pickLocalAudioFile(preferCopyToDb = false): Promise<PickedAudioResult | null> {
  const win = window as unknown as {
    showOpenFilePicker?: (opts: unknown) => Promise<FileSystemFileHandle[]>;
  };

  if (!preferCopyToDb && typeof win.showOpenFilePicker === "function") {
    try {
      const handles = await win.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: "Аудиофайлы",
            accept: {
              "audio/*": [".mp3", ".flac", ".wav", ".ogg", ".m4a", ".aac", ".opus", ".webm"],
            },
          },
        ],
      });
      const handle = handles[0];
      if (!handle) return null;

      const file = await handle.getFile();
      const mediaKey = makeMediaKey();
      await putInStore(STORE_HANDLES, { key: mediaKey, handle, fileName: file.name });

      const tags = await readTagsSafe(file);
      const inferred = inferMetaFromFileName(file.name);

      return {
        sourceType: "local_handle",
        mediaKey,
        fileName: file.name,
        mimeType: file.type || "audio/mpeg",
        title: tags.title || inferred.title,
        artist: tags.artist || inferred.artist,
        coverDataUrl: tags.coverDataUrl ?? null,
      };
    } catch (err: unknown) {
      if (err && typeof err === "object" && (err as { name?: string }).name === "AbortError") {
        return null;
      }
      // Fall through to <input type="file"> if picker API fails
    }
  }

  // Fallback: standard file input -> store Blob in IndexedDB
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "audio/*,.mp3,.flac,.wav,.ogg,.m4a,.aac,.opus";
    input.style.display = "none";
    document.body.appendChild(input);

    const cleanup = () => {
      try {
        input.remove();
      } catch {
        // ignore
      }
    };

    input.addEventListener("cancel", () => {
      cleanup();
      resolve(null);
    });

    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      cleanup();
      if (!file) {
        resolve(null);
        return;
      }
      try {
        const mediaKey = makeMediaKey();
        await putInStore(STORE_BLOBS, { key: mediaKey, blob: file, fileName: file.name });
        const tags = await readTagsSafe(file);
        const inferred = inferMetaFromFileName(file.name);
        resolve({
          sourceType: "local_blob",
          mediaKey,
          fileName: file.name,
          mimeType: file.type || "audio/mpeg",
          title: tags.title || inferred.title,
          artist: tags.artist || inferred.artist,
          coverDataUrl: tags.coverDataUrl ?? null,
        });
      } catch {
        resolve(null);
      }
    });

    input.click();
  });
}

/**
 * Deletes only the IndexedDB reference/blob for a record.
 * NEVER touches or deletes the user's original audio file on disk.
 */
export async function deleteStoredMedia(mediaKey: string | null, sourceType: AudioSourceType): Promise<void> {
  if (!mediaKey) return;
  try {
    if (sourceType === "local_handle") {
      await deleteFromStore(STORE_HANDLES, mediaKey);
    } else if (sourceType === "local_blob") {
      await deleteFromStore(STORE_BLOBS, mediaKey);
    }
  } catch {
    // ignore cleanup errors
  }
}

export interface ResolvedPlaybackSource {
  url: string;
  fallbackUrls?: string[];
  selectedQuality: SelectedAudioSource | null;
  revoke: () => void;
}

/**
 * Returns mirror fallback URLs for known hosts that may be regionally blocked (e.g. huggingface.co -> hf-mirror.com).
 */
export function buildMirrorFallbackUrls(url: string): string[] {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "huggingface.co" && !parsed.search && !parsed.hash && /^\/datasets\/naloz\/YMliberty\/resolve\/main\/tracks\/\d+\.mp3$/.test(parsed.pathname)) {
      const mirror = new URL(url);
      mirror.hostname = "hf-mirror.com";
      return [mirror.toString()];
    }
  } catch {
    // ignore
  }
  return [];
}

/**
 * Resolves a LibertyTrackRecord into a playable URL for HTMLAudioElement,
 * choosing the best matching source variant according to qualityPreference.
 */
export async function resolveRecordToAudioUrl(
  record: LibertyTrackRecord,
  allowPermissionPrompt = false,
  qualityPreference: AudioQualityPreference = "auto"
): Promise<ResolvedPlaybackSource> {
  const effectivePref = record.preferredQuality ?? qualityPreference;
  const available = getAvailableSourcesForRecord(record);
  const selectedQuality = selectAudioSourceVariant(available, effectivePref);

  if (record.sourceType === "https_url") {
    const chosenUrl = selectedQuality?.variant.url ?? record.audioUrl;
    const check = validateHttpsAudioUrl(chosenUrl);
    if (!check.valid || !check.normalized) {
      throw new Error(check.error || "Некорректная HTTPS-ссылка на аудио.");
    }
    const alternate = getPlaybackAlternative(record.spotifyTrackId, check.normalized);
    return {
      url: alternate ?? check.normalized,
      fallbackUrls: alternate
        ? [check.normalized, ...buildMirrorFallbackUrls(check.normalized)]
        : buildMirrorFallbackUrls(check.normalized),
      selectedQuality,
      revoke: () => {},
    };
  }

  if (!record.mediaKey) {
    throw new Error("Локальный файл не привязан к этой записи. Выберите файл заново.");
  }

  if (record.sourceType === "local_handle") {
    const entry = await getFromStore<{ key: string; handle: FileSystemFileHandle; fileName?: string }>(
      STORE_HANDLES,
      record.mediaKey
    );
    if (!entry?.handle) {
      throw new Error("Ссылка на локальный файл отсутствует в хранилище. Выберите файл заново.");
    }

    const handleWithPerm = entry.handle as FileSystemFileHandle & {
      queryPermission?: (desc: { mode: string }) => Promise<string>;
      requestPermission?: (desc: { mode: string }) => Promise<string>;
    };

    if (typeof handleWithPerm.queryPermission === "function") {
      const state = await handleWithPerm.queryPermission({ mode: "read" });
      if (state !== "granted") {
        if (allowPermissionPrompt && typeof handleWithPerm.requestPermission === "function") {
          const reqState = await handleWithPerm.requestPermission({ mode: "read" });
          if (reqState !== "granted") {
            throw new Error("Нет разрешения на чтение локального файла. Откройте запись и выберите файл заново.");
          }
        } else {
          throw new Error(
            "После перезапуска Spotify требуется подтвердить доступ к локальному файлу (нажмите «Проверить» или выберите файл заново)."
          );
        }
      }
    }

    let file: File;
    try {
      file = await entry.handle.getFile();
    } catch (err: unknown) {
      const name = err && typeof err === "object" ? (err as { name?: string }).name : "";
      if (name === "NotFoundError") {
        throw new Error(
          `Локальный файл «${record.fileName || entry.fileName || "аудио"}» был удалён или перемещён.`
        );
      }
      throw new Error(
        `Не удалось открыть локальный файл «${record.fileName || entry.fileName || "аудио"}»: ${String(err)}`
      );
    }

    const blobUrl = URL.createObjectURL(file);
    return {
      url: blobUrl,
      selectedQuality,
      revoke: () => URL.revokeObjectURL(blobUrl),
    };
  }

  // local_blob
  const entry = await getFromStore<{ key: string; blob: Blob }>(STORE_BLOBS, record.mediaKey);
  if (!entry?.blob) {
    throw new Error("Локальная копия аудиофайла не найдена в базе. Добавьте файл заново.");
  }
  const blobUrl = URL.createObjectURL(entry.blob);
  return {
    url: blobUrl,
    selectedQuality,
    revoke: () => URL.revokeObjectURL(blobUrl),
  };
}

/**
 * Checks whether a track's audio source is currently reachable/readable.
 */
export async function checkRecordSource(record: LibertyTrackRecord): Promise<SourceCheckResult> {
  if (record.sourceType === "https_url") {
    const check = validateHttpsAudioUrl(record.audioUrl);
    if (!check.valid || !check.normalized) {
      return { ok: false, message: check.error || "Некорректный URL." };
    }
    const candidates = [check.normalized, ...buildMirrorFallbackUrls(check.normalized)];
    for (let i = 0; i < candidates.length; i++) {
      const candidateUrl = candidates[i];
      const probe = await new Promise<SourceCheckResult>((resolve) => {
        const audio = new Audio();
        audio.preload = "metadata";
        let settled = false;
        const done = (res: SourceCheckResult) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          audio.src = "";
          resolve(res);
        };
        const timer = setTimeout(() => {
          done({ ok: false, message: "Превышено время ожидания ответа от сервера (таймаут 5 с)." });
        }, 5000);

        audio.addEventListener("loadedmetadata", () => {
          const dur = Number.isFinite(audio.duration) ? ` (${Math.round(audio.duration)} с)` : "";
          const viaMirror = i > 0 ? " через зеркало hf-mirror.com" : "";
          done({ ok: true, message: `Источник доступен${viaMirror}${dur}.` });
        });
        audio.addEventListener("error", () => {
          done({ ok: false, message: "Не удалось загрузить аудио по указанному URL (недоступен или неверный формат)." });
        });
        audio.src = candidateUrl;
      });
      if (probe.ok) return probe;
      if (i === candidates.length - 1) return probe;
    }
  }

  try {
    const resolved = await resolveRecordToAudioUrl(record, true);
    resolved.revoke();
    return { ok: true, message: `Локальный файл «${record.fileName || "аудио"}» доступен.` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: msg,
      needsPermission: msg.includes("разрешения") || msg.includes("подтвердить доступ"),
    };
  }
}
