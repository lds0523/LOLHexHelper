import fs from 'node:fs';
import { app, nativeImage, type NativeImage } from 'electron';
import type { DiskCache } from '../cache/diskCache';

const ICON_CACHE_KEY = 'app_icon_lol_h';
const SIZE = 32;

const LOL_EXE_SUBPATHS = [
  'WeGameApps\\英雄联盟\\LeagueClient\\LeagueClient.exe',
  'Program Files\\Tencent\\英雄联盟\\LeagueClient\\LeagueClient.exe',
  'Program Files (x86)\\Tencent\\英雄联盟\\LeagueClient\\LeagueClient.exe',
  '英雄联盟\\LeagueClient\\LeagueClient.exe',
  'Riot Games\\League of Legends\\LeagueClient.exe',
];

function findLocalLolExe(): string | null {
  for (let code = 67; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    if (!fs.existsSync(drive)) continue;
    for (const sub of LOL_EXE_SUBPATHS) {
      const full = `${drive}${sub}`;
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

/**
 * Draw a crisp 15x15 bottom-right Hextech badge with a bold "H" onto a 32x32 BGRA buffer.
 */
function overlayHBadge(buf: Buffer): void {
  const bx0 = 16;
  const by0 = 16;
  const bx1 = 31;
  const by1 = 31;

  // 1. Draw rounded dark-cyan badge background + bright cyan/gold border
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const isCorner =
        (x === bx0 || x === bx1) && (y === by0 || y === by1);
      if (isCorner) continue;

      const isBorder = x === bx0 || x === bx1 || y === by0 || y === by1;
      const idx = (y * SIZE + x) * 4;
      if (isBorder) {
        // #0AC8B9 Hextech cyan border
        buf[idx] = 185; // B
        buf[idx + 1] = 200; // G
        buf[idx + 2] = 10; // R
        buf[idx + 3] = 255; // A
      } else {
        // #071E2E deep navy-cyan fill
        buf[idx] = 46; // B
        buf[idx + 1] = 30; // G
        buf[idx + 2] = 7; // R
        buf[idx + 3] = 255; // A
      }
    }
  }

  // 2. Draw crisp 7x9 bold letter "H" centered inside [17..30] x [17..30] -> origin (20, 19)
  const glyph = [
    '1100011',
    '1100011',
    '1100011',
    '1100011',
    '1111111',
    '1100011',
    '1100011',
    '1100011',
    '1100011',
  ];
  const gx0 = 20;
  const gy0 = 19;
  for (let row = 0; row < glyph.length; row++) {
    for (let col = 0; col < glyph[row].length; col++) {
      if (glyph[row][col] !== '1') continue;
      const x = gx0 + col;
      const y = gy0 + row;
      const idx = (y * SIZE + x) * 4;
      // Bright gold-white #FFF3D1
      buf[idx] = 209; // B
      buf[idx + 1] = 243; // G
      buf[idx + 2] = 255; // R
      buf[idx + 3] = 255; // A
    }
  }
}

/**
 * Fallback 32x32 classic LOL gold "L" emblem on deep blue background + "H" corner badge.
 */
function buildFallbackLolIcon(): NativeImage {
  const buf = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const idx = (y * SIZE + x) * 4;
      // Deep LOL blue background (#0B2242) with gold frame (#C8AA6E)
      let r = 11;
      let g = 34;
      let b = 66;
      const a = 255;
      if (x <= 1 || x >= SIZE - 2 || y <= 1 || y >= SIZE - 2) {
        r = 200;
        g = 170;
        b = 110;
      }
      // Classic bold gold "L" in upper-left/center
      const inVertical = x >= 7 && x <= 12 && y >= 5 && y <= 24;
      const inHorizontal = x >= 7 && x <= 21 && y >= 20 && y <= 25;
      if (inVertical || inHorizontal) {
        r = 232;
        g = 195;
        b = 108;
      }
      buf[idx] = b;
      buf[idx + 1] = g;
      buf[idx + 2] = r;
      buf[idx + 3] = a;
    }
  }
  overlayHBadge(buf);
  return nativeImage.createFromBitmap(buf, { width: SIZE, height: SIZE });
}

export function getCachedAppIconSync(cache: DiskCache): NativeImage {
  const cachedPng = cache.readBinary(ICON_CACHE_KEY, '.png');
  if (cachedPng) {
    const img = nativeImage.createFromBuffer(cachedPng);
    if (!img.isEmpty()) return img;
  }
  return buildFallbackLolIcon();
}

/**
 * Extracts the real local LeagueClient.exe icon (once), overlays the "H" corner badge,
 * persists it to DiskCache (icons/app_icon_lol_h.png), and returns the final NativeImage.
 */
export async function ensureLolHAppIcon(cache: DiskCache): Promise<NativeImage> {
  const existing = cache.readBinary(ICON_CACHE_KEY, '.png');
  if (existing) {
    const img = nativeImage.createFromBuffer(existing);
    if (!img.isEmpty()) return img;
  }

  try {
    const exePath = findLocalLolExe();
    if (exePath) {
      const rawIcon = await app.getFileIcon(exePath, { size: 'normal' });
      if (!rawIcon.isEmpty()) {
        const resized = rawIcon.resize({ width: SIZE, height: SIZE, quality: 'best' });
        const bitmap = Buffer.from(resized.toBitmap());
        if (bitmap.length >= SIZE * SIZE * 4) {
          overlayHBadge(bitmap);
          const composited = nativeImage.createFromBitmap(bitmap, { width: SIZE, height: SIZE });
          cache.writeBinary(ICON_CACHE_KEY, composited.toPNG(), '.png');
          return composited;
        }
      }
    }
  } catch {
    // Fall back to drawn LOL emblem
  }

  const fallback = buildFallbackLolIcon();
  cache.writeBinary(ICON_CACHE_KEY, fallback.toPNG(), '.png');
  return fallback;
}
