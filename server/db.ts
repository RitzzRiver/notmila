import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './config';

export type CardType =
  | 'note'
  | 'heading'
  | 'todo'
  | 'image'
  | 'link'
  | 'file'
  | 'color'
  | 'board'
  | 'section';

export interface Board {
  id: string;
  parentId: string | null;
  title: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Card {
  id: string;
  boardId: string;
  type: CardType;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  data: Record<string, any>;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Asset {
  id: string;
  filename: string;
  originalName: string;
  mime: string;
  size: number;
  createdAt: number;
}

const db = new DatabaseSync(path.join(DATA_DIR, 'notmila.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS boards (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES boards(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#e7e1d5',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_boards_parent ON boards(parent_id);

  CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    w REAL NOT NULL,
    h REAL NOT NULL,
    z REAL NOT NULL DEFAULT 0,
    data TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_cards_board ON cards(board_id);

  CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

const now = () => Date.now();
const newId = () => randomUUID();

function mapBoard(row: any): Board {
  return {
    id: row.id,
    parentId: row.parent_id ?? null,
    title: row.title,
    color: row.color,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
  };
}

function mapCard(row: any): Card {
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(row.data || '{}');
  } catch {
    data = {};
  }
  return {
    id: row.id,
    boardId: row.board_id,
    type: row.type,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    z: row.z,
    data,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
  };
}

export const BOARD_COLORS = [
  '#e2643b',
  '#7a9e7e',
  '#c9a227',
  '#6f86b8',
  '#a779b8',
  '#d17b8f',
  '#5f9ea0',
  '#8b8175',
];

export function listBoards(): Board[] {
  const rows = db
    .prepare('SELECT * FROM boards WHERE deleted_at IS NULL ORDER BY created_at ASC')
    .all();
  return rows.map(mapBoard);
}

export function getBoard(id: string): Board | null {
  const row = db.prepare('SELECT * FROM boards WHERE id = ? AND deleted_at IS NULL').get(id);
  return row ? mapBoard(row) : null;
}

export function boardPath(id: string): Board[] {
  const chain: Board[] = [];
  let current: string | null = id;
  let guard = 0;
  while (current && guard++ < 100) {
    const row: any = db.prepare('SELECT * FROM boards WHERE id = ?').get(current);
    if (!row) break;
    chain.unshift(mapBoard(row));
    current = row.parent_id ?? null;
  }
  return chain;
}

export function createBoard(input: {
  parentId?: string | null;
  title?: string;
  color?: string;
}): Board {
  const id = newId();
  const ts = now();
  const count = (db.prepare('SELECT COUNT(*) AS n FROM boards').get() as any).n as number;
  const color = input.color || BOARD_COLORS[count % BOARD_COLORS.length];
  db.prepare(
    'INSERT INTO boards (id, parent_id, title, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, input.parentId ?? null, input.title?.trim() || 'Board sin título', color, ts, ts);
  return getBoard(id)!;
}

export function updateBoard(
  id: string,
  patch: { title?: string; color?: string; parentId?: string | null },
): Board | null {
  const board = getBoard(id);
  if (!board) return null;
  const title = patch.title !== undefined ? patch.title.trim().slice(0, 200) || 'Sin título' : board.title;
  const color = patch.color ?? board.color;
  const parentId = patch.parentId !== undefined ? patch.parentId : board.parentId;
  if (parentId === id) return board;
  db.prepare('UPDATE boards SET title = ?, color = ?, parent_id = ?, updated_at = ? WHERE id = ?').run(
    title,
    color,
    parentId,
    now(),
    id,
  );
  return getBoard(id);
}

export function deleteBoard(id: string): boolean {
  const ts = now();
  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `WITH RECURSIVE tree(id) AS (
           SELECT id FROM boards WHERE id = ?
           UNION ALL
           SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
         )
         UPDATE boards SET deleted_at = ? WHERE id IN (SELECT id FROM tree) AND deleted_at IS NULL`,
      )
      .run(id, ts);
    if (Number(result.changes) === 0) {
      db.exec('ROLLBACK');
      return false;
    }
    db.prepare(
      `WITH RECURSIVE tree(id) AS (
         SELECT id FROM boards WHERE id = ?
         UNION ALL
         SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
       )
       UPDATE cards SET deleted_at = ?, updated_at = ?
       WHERE type = 'board' AND deleted_at IS NULL
         AND json_extract(data, '$.boardId') IN (SELECT id FROM tree)`,
    ).run(id, ts, ts);
    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function restoreBoard(id: string): boolean {
  const ts = now();
  db.exec('BEGIN');
  try {
    const result = db
      .prepare(
        `WITH RECURSIVE
           up(id) AS (
             SELECT id FROM boards WHERE id = ?
             UNION
             SELECT b.parent_id FROM boards b JOIN up ON b.id = up.id WHERE b.parent_id IS NOT NULL
           ),
           down(id) AS (
             SELECT id FROM boards WHERE id = ?
             UNION
             SELECT b.id FROM boards b JOIN down ON b.parent_id = down.id
           )
         UPDATE boards SET deleted_at = NULL
         WHERE id IN (SELECT id FROM up) OR id IN (SELECT id FROM down)`,
      )
      .run(id, id);
    if (Number(result.changes) === 0) {
      db.exec('ROLLBACK');
      return false;
    }
    db.prepare(
      `WITH RECURSIVE
         up(id) AS (
           SELECT id FROM boards WHERE id = ?
           UNION
           SELECT b.parent_id FROM boards b JOIN up ON b.id = up.id WHERE b.parent_id IS NOT NULL
         ),
         down(id) AS (
           SELECT id FROM boards WHERE id = ?
           UNION
           SELECT b.id FROM boards b JOIN down ON b.parent_id = down.id
         )
       UPDATE cards SET deleted_at = NULL, updated_at = ?
       WHERE type = 'board' AND deleted_at IS NOT NULL
         AND json_extract(data, '$.boardId') IN (SELECT id FROM up UNION SELECT id FROM down)`,
    ).run(id, id, ts);
    db.exec('COMMIT');
    return true;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function purgeBoard(id: string): boolean {
  db.exec('BEGIN');
  try {
    db.prepare(
      `WITH RECURSIVE tree(id) AS (
         SELECT id FROM boards WHERE id = ?
         UNION ALL
         SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
       )
       DELETE FROM cards
       WHERE type = 'board' AND json_extract(data, '$.boardId') IN (SELECT id FROM tree)`,
    ).run(id);
    const result = db
      .prepare(
        `WITH RECURSIVE tree(id) AS (
           SELECT id FROM boards WHERE id = ?
           UNION ALL
           SELECT b.id FROM boards b JOIN tree t ON b.parent_id = t.id
         )
         DELETE FROM boards WHERE id IN (SELECT id FROM tree)`,
      )
      .run(id);
    db.exec('COMMIT');
    return Number(result.changes) > 0;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function listCards(boardId: string): Card[] {
  const rows = db
    .prepare(
      'SELECT * FROM cards WHERE board_id = ? AND deleted_at IS NULL ORDER BY z ASC, created_at ASC',
    )
    .all(boardId);
  return rows.map(mapCard);
}

export function getCard(id: string): Card | null {
  const row = db.prepare('SELECT * FROM cards WHERE id = ?').get(id);
  return row ? mapCard(row) : null;
}

export function nextZ(boardId: string): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(z), 0) AS z FROM cards WHERE board_id = ?')
    .get(boardId) as any;
  return Number(row.z) + 1;
}

export function minZ(boardId: string): number {
  const row = db
    .prepare('SELECT COALESCE(MIN(z), 0) AS z FROM cards WHERE board_id = ?')
    .get(boardId) as any;
  return Number(row.z) - 1;
}

export function createCard(input: {
  boardId: string;
  type: CardType;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  z?: number;
  data?: Record<string, any>;
}): Card {
  const id = newId();
  const ts = now();
  const z = input.z ?? nextZ(input.boardId);
  db.prepare(
    `INSERT INTO cards (id, board_id, type, x, y, w, h, z, data, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.boardId,
    input.type,
    Math.round(input.x ?? 0),
    Math.round(input.y ?? 0),
    Math.round(input.w ?? 280),
    Math.round(input.h ?? 180),
    z,
    JSON.stringify(input.data ?? {}),
    ts,
    ts,
  );
  return getCard(id)!;
}

export function updateCard(
  id: string,
  patch: {
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    z?: number;
    data?: Record<string, any>;
    boardId?: string;
  },
): Card | null {
  const card = getCard(id);
  if (!card) return null;
  const targetBoardId =
    patch.boardId && patch.boardId !== card.boardId ? patch.boardId : undefined;
  if (targetBoardId && !getBoard(targetBoardId)) return null;
  const fields: string[] = [];
  const values: any[] = [];
  for (const key of ['x', 'y', 'w', 'h', 'z'] as const) {
    if (typeof patch[key] === 'number' && Number.isFinite(patch[key])) {
      fields.push(`${key} = ?`);
      values.push(Math.round(patch[key] as number));
    }
  }
  if (targetBoardId) {
    fields.push('board_id = ?');
    values.push(targetBoardId);
    if (typeof patch.z !== 'number') {
      fields.push('z = ?');
      values.push(nextZ(targetBoardId));
    }
  }
  if (patch.data && typeof patch.data === 'object') {
    fields.push('data = ?');
    values.push(JSON.stringify(patch.data));
  }
  if (!fields.length) return card;
  fields.push('updated_at = ?');
  values.push(now(), id);
  db.prepare(`UPDATE cards SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return getCard(id);
}

export function deleteCard(id: string): boolean {
  const result = db
    .prepare('UPDATE cards SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
    .run(now(), id);
  return Number(result.changes) > 0;
}

export function restoreCard(id: string): Card | null {
  const card = getCard(id);
  if (!card) return null;
  db.prepare('UPDATE cards SET deleted_at = NULL WHERE id = ?').run(id);
  restoreBoard(card.boardId);
  return getCard(id);
}

export function purgeCard(id: string): boolean {
  const result = db.prepare('DELETE FROM cards WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function duplicateCard(id: string): Card | null {
  const card = getCard(id);
  if (!card) return null;
  return createCard({
    boardId: card.boardId,
    type: card.type,
    x: card.x + 28,
    y: card.y + 28,
    w: card.w,
    h: card.h,
    data: card.data,
  });
}

export function boardCardCount(boardId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM cards WHERE board_id = ? AND deleted_at IS NULL')
    .get(boardId) as any;
  return Number(row.n);
}

export function listTrash(): { boards: (Board & { cardCount: number })[]; cards: (Card & { boardTitle: string })[] } {
  const boards = db
    .prepare('SELECT * FROM boards WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    .all()
    .map((row: any) => {
      const board = mapBoard(row);
      const count = (
        db
          .prepare('SELECT COUNT(*) AS n FROM cards WHERE board_id = ? AND deleted_at IS NULL')
          .get(board.id) as any
      ).n as number;
      return { ...board, cardCount: Number(count) };
    });
  const cards = db
    .prepare(
      `SELECT c.*, b.title AS board_title FROM cards c
       JOIN boards b ON b.id = c.board_id
       WHERE c.deleted_at IS NOT NULL ORDER BY c.deleted_at DESC`,
    )
    .all()
    .map((row: any) => ({ ...mapCard(row), boardTitle: row.board_title }));
  return { boards, cards };
}

export function searchAll(query: string): {
  boards: Board[];
  cards: (Card & { boardTitle: string })[];
} {
  const q = `%${query.replace(/[%_]/g, '')}%`;
  const boards = db
    .prepare(
      `SELECT * FROM boards WHERE deleted_at IS NULL AND title LIKE ? COLLATE NOCASE
       ORDER BY updated_at DESC LIMIT 12`,
    )
    .all(q)
    .map(mapBoard);
  const cards = db
    .prepare(
      `SELECT c.*, b.title AS board_title FROM cards c
       JOIN boards b ON b.id = c.board_id
       WHERE c.deleted_at IS NULL AND b.deleted_at IS NULL AND c.data LIKE ? COLLATE NOCASE
       ORDER BY c.updated_at DESC LIMIT 40`,
    )
    .all(q)
    .map((row: any) => ({ ...mapCard(row), boardTitle: row.board_title }));
  return { boards, cards };
}

export function createAsset(input: {
  filename: string;
  originalName: string;
  mime: string;
  size: number;
}): Asset {
  const id = newId();
  const ts = now();
  db.prepare(
    'INSERT INTO assets (id, filename, original_name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, input.filename, input.originalName, input.mime, input.size, ts);
  return { id, ...input, createdAt: ts };
}

export function getAsset(id: string): Asset | null {
  const row: any = db.prepare('SELECT * FROM assets WHERE id = ?').get(id);
  if (!row) return null;
  return {
    id: row.id,
    filename: row.filename,
    originalName: row.original_name,
    mime: row.mime,
    size: row.size,
    createdAt: row.created_at,
  };
}

export function countBoards(): number {
  return Number((db.prepare('SELECT COUNT(*) AS n FROM boards').get() as any).n);
}

function seed() {
  const root = createBoard({ title: 'Mi espacio', color: '#2f3a34' });
  const refs = createBoard({ parentId: root.id, title: 'Referencias', color: '#7a9e7e' });
  const mood = createBoard({ parentId: root.id, title: 'Moodboard otoño', color: '#e2643b' });

  createCard({
    boardId: root.id,
    type: 'heading',
    x: 80,
    y: 48,
    w: 640,
    h: 92,
    data: { text: 'Tu espacio creativo' },
  });
  createCard({
    boardId: root.id,
    type: 'note',
    x: 80,
    y: 176,
    w: 300,
    h: 220,
    data: {
      color: '#fff3c4',
      text: 'Arrastra notas, suelta imágenes o pega enlaces sobre el lienzo.\n\nDoble clic en el fondo para crear una nota rápida.',
    },
  });
  createCard({
    boardId: root.id,
    type: 'todo',
    x: 410,
    y: 176,
    w: 300,
    h: 240,
    data: {
      title: 'Primeros pasos',
      items: [
        { id: randomUUID(), text: 'Crear una sub-board', done: false },
        { id: randomUUID(), text: 'Importar una carpeta', done: false },
        { id: randomUUID(), text: 'Soltar imágenes en el lienzo', done: false },
      ],
    },
  });
  createCard({
    boardId: root.id,
    type: 'section',
    x: 750,
    y: 150,
    w: 540,
    h: 420,
    data: { title: 'Paleta y referencias', color: '#f3e9df' },
  });
  createCard({
    boardId: root.id,
    type: 'color',
    x: 790,
    y: 222,
    w: 190,
    h: 160,
    data: { color: '#e2643b', label: 'Terracota' },
  });
  createCard({
    boardId: root.id,
    type: 'color',
    x: 1000,
    y: 222,
    w: 190,
    h: 160,
    data: { color: '#7a9e7e', label: 'Salvia' },
  });
  createCard({
    boardId: root.id,
    type: 'link',
    x: 790,
    y: 404,
    w: 400,
    h: 122,
    data: {
      url: 'https://milanote.com',
      title: 'Milanote',
      description: 'La inspiración detrás de notmila',
    },
  });
  createCard({
    boardId: root.id,
    type: 'board',
    x: 80,
    y: 436,
    w: 270,
    h: 130,
    data: { boardId: refs.id },
  });
  createCard({
    boardId: root.id,
    type: 'board',
    x: 380,
    y: 436,
    w: 270,
    h: 130,
    data: { boardId: mood.id },
  });
  createCard({
    boardId: refs.id,
    type: 'heading',
    x: 80,
    y: 52,
    w: 560,
    h: 86,
    data: { text: 'Referencias' },
  });
  createCard({
    boardId: refs.id,
    type: 'note',
    x: 80,
    y: 170,
    w: 340,
    h: 200,
    data: {
      color: '#ddf2e4',
      text: 'Guarda aquí lo que te inspire: imágenes, enlaces, colores y notas.\n\nCrea más sub-boards desde el menú de la barra lateral.',
    },
  });
}

if (countBoards() === 0) {
  seed();
}
