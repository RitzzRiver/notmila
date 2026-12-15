import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UPLOAD_DIR } from './config';
import { createAsset, createBoard, createCard, listCards } from './db';

const IMAGE_EXT = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.avif',
  '.svg',
  '.bmp',
]);
const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.text']);
const IGNORED = new Set([
  'node_modules',
  '__MACOSX',
  '.git',
  '.svn',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
]);

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.csv': 'text/csv',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.zip': 'application/zip',
  '.psd': 'image/vnd.adobe.photoshop',
  '.ai': 'application/postscript',
  '.fig': 'application/octet-stream',
  '.sketch': 'application/octet-stream',
};

export interface ScanFolder {
  name: string;
  path: string;
  files: number;
  images: number;
  truncated: boolean;
}

export interface ScanResult {
  path: string;
  name: string;
  exists: boolean;
  error?: string;
  folders: ScanFolder[];
  rootFiles: number;
  rootImages: number;
  totalFiles: number;
  totalImages: number;
}

export interface ImportOptions {
  path: string;
  boardId: string;
  createBoards: boolean;
  depth: number;
  imagesOnly: boolean;
  maxFiles: number;
}

export interface ImportResult {
  targetBoardId: string;
  createdBoardIds: string[];
  boardsCreated: number;
  cardsCreated: number;
  filesCopied: number;
  skipped: number;
  truncated: boolean;
  warnings: string[];
}

export function resolveUserPath(input: string): string {
  let p = (input || '').trim();
  if (!p) return '';
  if (p === '~') p = os.homedir();
  else if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
  return path.resolve(p);
}

function isIgnored(name: string): boolean {
  return name.startsWith('.') || IGNORED.has(name);
}

function humanize(filename: string): string {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext).replace(/[-_]+/g, ' ').trim();
  return base || filename;
}

function mimeFor(file: string): string {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

async function walkFiles(
  dir: string,
  depth: number,
  limit: number,
  imagesOnly = false,
): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = [];
  let truncated = false;

  async function visit(current: string, level: number) {
    if (files.length >= limit) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    for (const entry of entries) {
      if (files.length >= limit) {
        truncated = true;
        return;
      }
      if (isIgnored(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (level < depth) await visit(full, level + 1);
      } else if (entry.isFile()) {
        if (imagesOnly && !IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) continue;
        files.push(full);
      }
    }
  }

  await visit(dir, 1);
  return { files, truncated };
}

async function imageDimensions(file: string): Promise<{ w: number; h: number } | null> {
  let handle;
  try {
    handle = await fsp.open(file, 'r');
    const buffer = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const b = buffer.subarray(0, bytesRead);
    if (b.length >= 24 && b.toString('ascii', 1, 4) === 'PNG') {
      return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    }
    if (b.length >= 10 && b.toString('ascii', 0, 3) === 'GIF') {
      return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    }
    if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const kind = b.toString('ascii', 12, 16);
      if (kind === 'VP8X') {
        return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
      }
      if (kind === 'VP8 ') {
        return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      }
      if (kind === 'VP8L') {
        const w = 1 + (((b[22] & 0x3f) << 8) | b[21]);
        const h = 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6));
        return { w, h };
      }
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let off = 2;
      while (off + 9 < b.length) {
        if (b[off] !== 0xff) {
          off++;
          continue;
        }
        const marker = b[off + 1];
        if (marker === 0xd8 || marker === 0xd9) {
          off += 2;
          continue;
        }
        const len = b.readUInt16BE(off + 2);
        const isSof =
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf);
        if (isSof) {
          return { h: b.readUInt16BE(off + 5), w: b.readUInt16BE(off + 7) };
        }
        off += 2 + len;
      }
    }
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
  return null;
}

async function copyAsAsset(file: string): Promise<{
  assetId: string;
  name: string;
  size: number;
  mime: string;
  width?: number;
  height?: number;
}> {
  const stat = await fsp.stat(file);
  const ext = path.extname(file).toLowerCase();
  const filename = `${randomUUID()}${ext}`;
  await fsp.copyFile(file, path.join(UPLOAD_DIR, filename));
  const asset = createAsset({
    filename,
    originalName: path.basename(file),
    mime: mimeFor(file),
    size: stat.size,
  });
  const dims = IMAGE_EXT.has(ext) && ext !== '.svg' ? await imageDimensions(file) : null;
  return {
    assetId: asset.id,
    name: path.basename(file),
    size: stat.size,
    mime: asset.mime,
    width: dims?.w,
    height: dims?.h,
  };
}

async function readText(file: string): Promise<string | null> {
  try {
    const stat = await fsp.stat(file);
    if (stat.size > 1_500_000) return null;
    const text = await fsp.readFile(file, 'utf8');
    return text.slice(0, 6000);
  } catch {
    return null;
  }
}

export async function scanFolder(input: string, depth = 2): Promise<ScanResult> {
  const resolved = resolveUserPath(input);
  const result: ScanResult = {
    path: resolved,
    name: path.basename(resolved) || resolved,
    exists: false,
    folders: [],
    rootFiles: 0,
    rootImages: 0,
    totalFiles: 0,
    totalImages: 0,
  };
  if (!resolved) {
    result.error = 'Indica una ruta de carpeta.';
    return result;
  }
  try {
    const stat = await fsp.stat(resolved);
    if (!stat.isDirectory()) {
      result.error = 'La ruta no es una carpeta.';
      return result;
    }
  } catch {
    result.error = 'No se encuentra esa carpeta.';
    return result;
  }
  result.exists = true;

  const root = await walkFiles(resolved, 1, 5000);
  result.rootFiles = root.files.length;
  result.rootImages = root.files.filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase())).length;

  const entries = await fsp.readdir(resolved, { withFileTypes: true });
  const dirs = entries
    .filter((e) => e.isDirectory() && !isIgnored(e.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  for (const dir of dirs) {
    const found = await walkFiles(path.join(resolved, dir.name), Math.max(1, depth), 5000);
    const images = found.files.filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase())).length;
    result.folders.push({
      name: dir.name,
      path: path.join(resolved, dir.name),
      files: found.files.length,
      images,
      truncated: found.truncated,
    });
    result.totalFiles += found.files.length;
    result.totalImages += images;
  }
  return result;
}

interface Layout {
  x: number;
  y: number;
  col: number;
  rowH: number;
}

const CARD_W = 260;
const GAP = 24;
const COLS = 4;

function place(layout: Layout, h: number): { x: number; y: number; w: number; h: number } {
  if (layout.col >= COLS) {
    layout.col = 0;
    layout.y += layout.rowH + GAP;
    layout.rowH = 0;
    layout.x = 64;
  }
  const pos = { x: layout.x, y: layout.y, w: CARD_W, h };
  layout.x += CARD_W + GAP;
  layout.col += 1;
  layout.rowH = Math.max(layout.rowH, h);
  return pos;
}

function freshLayout(existingCards: { x: number; y: number; w: number; h: number }[]): Layout {
  let bottom = 0;
  for (const card of existingCards) bottom = Math.max(bottom, card.y + card.h);
  return { x: 64, y: bottom > 0 ? Math.round(bottom + 72) : 64, col: 0, rowH: 0 };
}

export async function importFolder(options: ImportOptions): Promise<ImportResult> {
  const resolved = resolveUserPath(options.path);
  if (!resolved) throw new Error('Indica una ruta de carpeta.');
  const stat = await fsp.stat(resolved).catch(() => null);
  if (!stat || !stat.isDirectory()) throw new Error('La carpeta indicada no existe.');

  const depth = Math.min(5, Math.max(1, Math.round(options.depth || 2)));
  const maxFiles = Math.min(2000, Math.max(1, Math.round(options.maxFiles || 300)));
  const result: ImportResult = {
    targetBoardId: options.boardId,
    createdBoardIds: [],
    boardsCreated: 0,
    cardsCreated: 0,
    filesCopied: 0,
    skipped: 0,
    truncated: false,
    warnings: [],
  };

  const entries = await fsp.readdir(resolved, { withFileTypes: true });
  const subfolders = entries
    .filter((e) => e.isDirectory() && !isIgnored(e.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  let remaining = maxFiles;
  let target = options.boardId;
  let layout = freshLayout(listCards(options.boardId));

  async function addFile(file: string, boardId: string, layoutRef: Layout) {
    if (remaining <= 0) {
      result.truncated = true;
      return;
    }
    const ext = path.extname(file).toLowerCase();
    try {
      if (IMAGE_EXT.has(ext)) {
        const asset = await copyAsAsset(file);
        const ratio = asset.width && asset.height ? asset.height / asset.width : 0.72;
        const h = Math.max(150, Math.min(360, Math.round(CARD_W * ratio)));
        const pos = place(layoutRef, h);
        createCard({
          boardId,
          type: 'image',
          ...pos,
          data: {
            assetId: asset.assetId,
            caption: humanize(file),
            fit: 'cover',
            naturalW: asset.width,
            naturalH: asset.height,
          },
        });
        result.cardsCreated += 1;
        result.filesCopied += 1;
        remaining -= 1;
        return;
      }
      if (TEXT_EXT.has(ext)) {
        const text = await readText(file);
        if (text !== null) {
          const pos = place(layoutRef, 200);
          createCard({
            boardId,
            type: 'note',
            ...pos,
            data: {
              color: '#fffdf8',
              text: `${humanize(file)}\n\n${text}`.slice(0, 6000),
            },
          });
          result.cardsCreated += 1;
          result.filesCopied += 1;
          remaining -= 1;
          return;
        }
      }
      const asset = await copyAsAsset(file);
      const pos = place(layoutRef, 96);
      createCard({
        boardId,
        type: 'file',
        ...pos,
        data: {
          assetId: asset.assetId,
          name: asset.name,
          size: asset.size,
          mime: asset.mime,
        },
      });
      result.cardsCreated += 1;
      result.filesCopied += 1;
      remaining -= 1;
    } catch (error) {
      result.skipped += 1;
      if (result.warnings.length < 5) {
        result.warnings.push(`No se pudo importar ${path.basename(file)}`);
      }
    }
  }

  const rootWalk = await walkFiles(resolved, 1, remaining, options.imagesOnly);
  for (const file of rootWalk.files) {
    await addFile(file, target, layout);
  }
  if (rootWalk.truncated) result.truncated = true;

  for (const dir of subfolders) {
    if (remaining <= 0) {
      result.truncated = true;
      break;
    }
    const found = await walkFiles(
      path.join(resolved, dir.name),
      depth,
      remaining,
      options.imagesOnly,
    );
    if (found.truncated) result.truncated = true;
    if (options.createBoards && found.files.length === 0) continue;

    const boardId = options.createBoards
      ? createBoard({ parentId: options.boardId, title: humanize(dir.name) }).id
      : options.boardId;
    if (options.createBoards) {
      result.boardsCreated += 1;
      result.createdBoardIds.push(boardId);
      target = boardId;
    }
    const folderLayout = options.createBoards ? freshLayout([]) : layout;
    for (const file of found.files) {
      await addFile(file, boardId, folderLayout);
    }
    if (!options.createBoards) layout = folderLayout;
  }

  if (options.createBoards) result.targetBoardId = options.boardId;
  else result.targetBoardId = target;

  return result;
}

export function isImageName(name: string): boolean {
  return IMAGE_EXT.has(path.extname(name).toLowerCase());
}
