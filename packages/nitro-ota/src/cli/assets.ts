import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import type { OtaPlatform } from '../core/types';

export interface ExtractedOtaAsset {
  kind: 'image' | 'font';
  name: string;
  scale?: number;
  sha256: string;
  size: number;
  contentType: string;
  bytes: Uint8Array;
}

export interface PartitionedBundleAssets {
  /** Bitmap images & fonts that can be served over OTA via NitroUI's OTAAssetRegistry. */
  otaAssets: ExtractedOtaAsset[];
  /** Deterministic hash over embedded-only assets (e.g. SVG/PDF vectors) that require a native build. */
  embeddedAssetsHash: string;
}

const BITMAP_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const FONT_EXTS = new Set(['.ttf', '.otf']);

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function contentTypeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.ttf':
      return 'font/ttf';
    case '.otf':
      return 'font/otf';
    default:
      return 'application/octet-stream';
  }
}

function parseIosScale(raw: unknown): number {
  if (raw === '3x') return 3;
  if (raw === '2x') return 2;
  return 1;
}

function parseAndroidDrawableScale(dirName: string): number | null {
  switch (dirName) {
    case 'drawable-mdpi':
      return 1;
    case 'drawable-xhdpi':
      return 2;
    case 'drawable-xxhdpi':
      return 3;
    default:
      return null;
  }
}

function stripExt(filename: string): string {
  const ext = extname(filename);
  return ext ? filename.slice(0, -ext.length) : filename;
}

/**
 * Splits NitroUI's emitted release assets directory into:
 * - `otaAssets`: bitmap images & fonts deliverable via NitroUI's `OTAAssetRegistry`
 * - `embeddedAssetsHash`: hash of everything else (SVG/PDF vectors, unknown resources)
 *   that stays in the native fingerprint and requires a store build when changed.
 */
export function partitionBundleAssets(
  assetsDir: string,
  platform: OtaPlatform,
): PartitionedBundleAssets {
  if (!existsSync(assetsDir)) {
    return { otaAssets: [], embeddedAssetsHash: sha256Hex('empty') };
  }

  const otaAssets: ExtractedOtaAsset[] = [];
  const embeddedFiles: Array<{ rel: string; bytes: Uint8Array }> = [];

  const recordEmbeddedDir = (relPrefix: string, absDir: string) => {
    const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      const nextRel = relPrefix ? posix.join(relPrefix, entry.name) : entry.name;
      const fullPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        recordEmbeddedDir(nextRel, fullPath);
      } else if (entry.isFile()) {
        embeddedFiles.push({ rel: nextRel, bytes: new Uint8Array(readFileSync(fullPath)) });
      }
    }
  };

  if (platform === 'ios') {
    const topEntries = readdirSync(assetsDir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of topEntries) {
      const fullPath = join(assetsDir, entry.name);
      if (entry.isFile()) {
        // Root Contents.json of an xcassets catalog carries no resource payload.
        if (entry.name === 'Contents.json') continue;
        embeddedFiles.push({ rel: entry.name, bytes: new Uint8Array(readFileSync(fullPath)) });
        continue;
      }
      if (!entry.isDirectory()) continue;

      if (entry.name.endsWith('.dataset')) {
        const assetName = entry.name.slice(0, -'.dataset'.length);
        const files = readdirSync(fullPath, { withFileTypes: true })
          .filter((f) => f.isFile() && f.name !== 'Contents.json')
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

        const dataFile = files[0];
        if (files.length === 1 && dataFile) {
          const ext = extname(dataFile.name).toLowerCase();
          const dataBytes = new Uint8Array(readFileSync(join(fullPath, dataFile.name)));
          if (FONT_EXTS.has(ext)) {
            otaAssets.push({
              kind: 'font',
              name: assetName,
              sha256: sha256Hex(dataBytes),
              size: dataBytes.byteLength,
              contentType: contentTypeForExt(ext),
              bytes: dataBytes,
            });
            continue;
          }
          const webpMatch = assetName.match(/^(nitro_webp_.+)_([123])x$/);
          if (ext === '.webp' && webpMatch) {
            otaAssets.push({
              kind: 'image',
              name: webpMatch[1]!,
              scale: Number.parseInt(webpMatch[2]!, 10),
              sha256: sha256Hex(dataBytes),
              size: dataBytes.byteLength,
              contentType: 'image/webp',
              bytes: dataBytes,
            });
            continue;
          }
        }
        recordEmbeddedDir(entry.name, fullPath);
        continue;
      }

      if (entry.name.endsWith('.imageset')) {
        const assetName = entry.name.slice(0, -'.imageset'.length);
        const contentsPath = join(fullPath, 'Contents.json');
        let extracted: ExtractedOtaAsset[] | null = null;
        if (existsSync(contentsPath)) {
          try {
            const parsed = JSON.parse(readFileSync(contentsPath, 'utf8')) as {
              images?: Array<{ filename?: string; scale?: string }>;
            };
            const list = Array.isArray(parsed.images) ? parsed.images : [];
            const candidates: ExtractedOtaAsset[] = [];
            let allBitmaps = list.length > 0;
            for (const item of list) {
              if (!item.filename) continue;
              const ext = extname(item.filename).toLowerCase();
              const filePath = join(fullPath, item.filename);
              if (!BITMAP_EXTS.has(ext) || !existsSync(filePath) || !statSync(filePath).isFile()) {
                allBitmaps = false;
                break;
              }
              const bytes = new Uint8Array(readFileSync(filePath));
              candidates.push({
                kind: 'image',
                name: assetName,
                scale: parseIosScale(item.scale),
                sha256: sha256Hex(bytes),
                size: bytes.byteLength,
                contentType: contentTypeForExt(ext),
                bytes,
              });
            }
            if (allBitmaps && candidates.length > 0) {
              extracted = candidates;
            }
          } catch {
            extracted = null;
          }
        }
        if (extracted) {
          otaAssets.push(...extracted);
        } else {
          recordEmbeddedDir(entry.name, fullPath);
        }
        continue;
      }

      recordEmbeddedDir(entry.name, fullPath);
    }
  } else {
    // Android: drawable-{mdpi,xhdpi,xxhdpi} bitmaps + font/ fonts are OTA-deliverable; svg/ and anything else stays embedded.
    const topEntries = readdirSync(assetsDir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of topEntries) {
      const fullPath = join(assetsDir, entry.name);
      if (entry.isFile()) {
        embeddedFiles.push({ rel: entry.name, bytes: new Uint8Array(readFileSync(fullPath)) });
        continue;
      }
      if (!entry.isDirectory()) continue;

      const drawableScale = parseAndroidDrawableScale(entry.name);
      if (drawableScale !== null) {
        const files = readdirSync(fullPath, { withFileTypes: true }).sort((a, b) =>
          a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
        );
        for (const file of files) {
          const childPath = join(fullPath, file.name);
          const rel = posix.join(entry.name, file.name);
          if (!file.isFile()) {
            if (file.isDirectory()) recordEmbeddedDir(rel, childPath);
            continue;
          }
          const ext = extname(file.name).toLowerCase();
          const bytes = new Uint8Array(readFileSync(childPath));
          if (BITMAP_EXTS.has(ext)) {
            otaAssets.push({
              kind: 'image',
              name: stripExt(file.name),
              scale: drawableScale,
              sha256: sha256Hex(bytes),
              size: bytes.byteLength,
              contentType: contentTypeForExt(ext),
              bytes,
            });
          } else {
            embeddedFiles.push({ rel, bytes });
          }
        }
        continue;
      }

      if (entry.name === 'font') {
        const files = readdirSync(fullPath, { withFileTypes: true }).sort((a, b) =>
          a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
        );
        for (const file of files) {
          const childPath = join(fullPath, file.name);
          const rel = posix.join(entry.name, file.name);
          if (!file.isFile()) {
            if (file.isDirectory()) recordEmbeddedDir(rel, childPath);
            continue;
          }
          const ext = extname(file.name).toLowerCase();
          const bytes = new Uint8Array(readFileSync(childPath));
          if (FONT_EXTS.has(ext)) {
            otaAssets.push({
              kind: 'font',
              name: stripExt(file.name),
              sha256: sha256Hex(bytes),
              size: bytes.byteLength,
              contentType: contentTypeForExt(ext),
              bytes,
            });
          } else {
            embeddedFiles.push({ rel, bytes });
          }
        }
        continue;
      }

      recordEmbeddedDir(entry.name, fullPath);
    }
  }

  otaAssets.sort((a, b) => {
    const keyA = `${a.kind}:${a.name}:${a.scale ?? 0}`;
    const keyB = `${b.kind}:${b.name}:${b.scale ?? 0}`;
    return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
  });

  if (embeddedFiles.length === 0) {
    return { otaAssets, embeddedAssetsHash: sha256Hex('empty') };
  }

  embeddedFiles.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const digest = createHash('sha256');
  for (const file of embeddedFiles) {
    digest.update(file.rel).update('\0').update(sha256Hex(file.bytes)).update('\0');
  }

  return {
    otaAssets,
    embeddedAssetsHash: digest.digest('hex'),
  };
}
