import { invoke } from '@tauri-apps/api/core';
import type {
  Asset,
  Board,
  Card,
  ImportResult,
  LinkPreview,
  ScanResult,
  SearchResults,
  TrashData,
} from './types';

let desktop = false;
let assetBase = '';

export interface UploadedAsset {
  asset: Asset;
  width?: number;
  height?: number;
}

export function isDesktop(): boolean {
  return desktop;
}

export async function initApi(): Promise<void> {
  desktop =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !==
      'undefined';
  if (!desktop) return;
  const info = await invoke<{ assetBase: string; dataDir: string }>('get_runtime_info');
  assetBase = info.assetBase;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let message = `Error ${response.status}`;
    try {
      const body = await response.json();
      if (body?.error) message = body.error;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

function json(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function choose<T>(
  command: string,
  args: Record<string, unknown>,
  fallback: () => Promise<T>,
): Promise<T> {
  return desktop ? invoke<T>(command, args) : fallback();
}

export const api = {
  getBoards: () =>
    choose<{ boards: Board[] }>('get_boards', {}, () => request('/api/boards')),

  getBoard: (id: string) =>
    choose<{ board: Board; path: Board[]; cards: Card[] }>(
      'get_board',
      { id },
      () => request(`/api/boards/${id}`),
    ),

  createBoard: (input: { parentId?: string | null; title?: string; color?: string }) =>
    choose<{ board: Board }>('create_board', { input }, () =>
      request('/api/boards', json(input)),
    ),

  updateBoard: (id: string, patch: { title?: string; color?: string; parentId?: string | null }) =>
    choose<{ board: Board }>('update_board', { id, patch }, () =>
      request(`/api/boards/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      }),
    ),

  deleteBoard: (id: string) =>
    choose<{ ok: true }>('delete_board', { id }, () =>
      request(`/api/boards/${id}`, { method: 'DELETE' }),
    ),

  createCard: (input: {
    boardId: string;
    type: Card['type'];
    x: number;
    y: number;
    w: number;
    h: number;
    data?: Record<string, any>;
  }) =>
    choose<{ card: Card }>('create_card', { input }, () =>
      request('/api/cards', json(input)),
    ),

  updateCard: (
    id: string,
    patch: Partial<Pick<Card, 'x' | 'y' | 'w' | 'h' | 'z' | 'boardId'>> & {
      data?: Record<string, any>;
    },
  ) =>
    choose<{ card: Card }>('update_card', { id, patch }, () =>
      request(`/api/cards/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      }),
    ),

  deleteCard: (id: string) =>
    choose<{ ok: true }>('delete_card', { id }, () =>
      request(`/api/cards/${id}`, { method: 'DELETE' }),
    ),

  duplicateCard: (id: string) =>
    choose<{ card: Card }>('duplicate_card', { id }, () =>
      request(`/api/cards/${id}/duplicate`, { method: 'POST' }),
    ),

  upload: async (file: File): Promise<UploadedAsset> => {
    if (!desktop) {
      const form = new FormData();
      form.append('file', file);
      return request<{ asset: Asset }>('/api/upload', { method: 'POST', body: form });
    }
    const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
    return invoke<UploadedAsset>('upload_bytes', {
      name: file.name,
      mime: file.type || 'application/octet-stream',
      bytes,
    });
  },

  uploadPath: (path: string): Promise<UploadedAsset> => {
    if (!desktop) {
      return Promise.reject(new Error('La subida por ruta solo está disponible en la app de escritorio.'));
    }
    return invoke<UploadedAsset>('upload_path', { path });
  },

  scanFolder: (path: string, depth: number) =>
    choose<ScanResult>('scan_folder', { path, depth }, () =>
      request('/api/import/scan', json({ path, depth })),
    ),

  importFolder: (input: {
    path: string;
    boardId: string;
    createBoards: boolean;
    depth: number;
    imagesOnly: boolean;
    maxFiles: number;
  }) =>
    choose<ImportResult>('import_folder', { input }, () =>
      request('/api/import', json(input)),
    ),

  linkPreview: (url: string) =>
    choose<LinkPreview>('link_preview', { url }, () =>
      request(`/api/link-preview?url=${encodeURIComponent(url)}`),
    ),

  search: (q: string) =>
    choose<SearchResults>('search', { query: q }, () =>
      request(`/api/search?q=${encodeURIComponent(q)}`),
    ),

  trash: () => choose<TrashData>('trash', {}, () => request('/api/trash')),

  restore: (kind: 'board' | 'card', id: string) =>
    choose<{ ok: true }>('restore', { kind, id }, () =>
      request('/api/trash/restore', json({ kind, id })),
    ),

  purge: (kind: 'board' | 'card', id: string) =>
    choose<{ ok: true }>('purge', { kind, id }, () =>
      request(`/api/trash/${kind}/${id}`, { method: 'DELETE' }),
    ),
};

export const assetUrl = (assetId: string, download = false) =>
  desktop
    ? `${assetBase}/asset/${assetId}${download ? '?download=1' : ''}`
    : `/api/assets/${assetId}${download ? '?download=1' : ''}`;

export async function openExternal(url: string): Promise<void> {
  if (desktop) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noreferrer');
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function humanizeName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return base || name;
}

export function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'ahora';
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `hace ${days} d`;
  return new Date(ts).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}
