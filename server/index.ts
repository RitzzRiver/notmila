import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { DATA_DIR, UPLOAD_DIR } from './config';
import {
  boardPath,
  createAsset,
  createBoard,
  createCard,
  deleteBoard,
  deleteCard,
  duplicateCard,
  getAsset,
  getBoard,
  getCard,
  listBoards,
  listCards,
  listTrash,
  purgeBoard,
  purgeCard,
  restoreBoard,
  restoreCard,
  searchAll,
  updateBoard,
  updateCard,
  type CardType,
} from './db';
import { importFolder, scanFolder } from './importer';
import { fetchLinkPreview } from './links';

const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HOST || '127.0.0.1';
const isProd = process.env.NODE_ENV === 'production';

const app = express();
app.use(express.json({ limit: '4mb' }));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
    cb(null, `${randomUUID()}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 150 * 1024 * 1024 } });

function fixName(name: string): string {
  if (/[\u00c0-\u00ff]/.test(name)) {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    if (!decoded.includes('\ufffd')) return decoded;
  }
  return name;
}

function fail(res: express.Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, dataDir: DATA_DIR });
});

app.get('/api/boards', (_req, res) => {
  res.json({ boards: listBoards() });
});

app.post('/api/boards', (req, res) => {
  const { parentId, title, color } = req.body || {};
  if (parentId && !getBoard(parentId)) return fail(res, 400, 'La board padre no existe.');
  const board = createBoard({
    parentId: parentId || null,
    title: typeof title === 'string' ? title : undefined,
    color: typeof color === 'string' ? color : undefined,
  });
  res.status(201).json({ board });
});

app.get('/api/boards/:id', (req, res) => {
  const board = getBoard(req.params.id);
  if (!board) return fail(res, 404, 'Board no encontrada.');
  res.json({
    board,
    path: boardPath(board.id),
    cards: listCards(board.id),
  });
});

app.patch('/api/boards/:id', (req, res) => {
  const { title, color, parentId } = req.body || {};
  if (parentId && !getBoard(parentId)) return fail(res, 400, 'La board padre no existe.');
  const board = updateBoard(req.params.id, {
    title: typeof title === 'string' ? title : undefined,
    color: typeof color === 'string' ? color : undefined,
    parentId: parentId === undefined ? undefined : parentId,
  });
  if (!board) return fail(res, 404, 'Board no encontrada.');
  res.json({ board });
});

app.delete('/api/boards/:id', (req, res) => {
  if (!getBoard(req.params.id)) return fail(res, 404, 'Board no encontrada.');
  deleteBoard(req.params.id);
  res.json({ ok: true });
});

app.get('/api/cards/:id', (req, res) => {
  const card = getCard(req.params.id);
  if (!card) return fail(res, 404, 'Tarjeta no encontrada.');
  res.json({ card });
});

app.post('/api/cards', (req, res) => {
  const { boardId, type, x, y, w, h, data } = req.body || {};
  const valid: CardType[] = [
    'note',
    'heading',
    'todo',
    'image',
    'link',
    'file',
    'color',
    'board',
    'section',
  ];
  if (!boardId || !getBoard(boardId)) return fail(res, 400, 'Board no válida.');
  if (!valid.includes(type)) return fail(res, 400, 'Tipo de tarjeta no válido.');
  const card = createCard({
    boardId,
    type,
    x: Number(x) || 0,
    y: Number(y) || 0,
    w: Number(w) || 280,
    h: Number(h) || 180,
    data: data && typeof data === 'object' ? data : {},
  });
  res.status(201).json({ card });
});

app.patch('/api/cards/:id', (req, res) => {
  const { x, y, w, h, z, data, boardId } = req.body || {};
  const card = updateCard(req.params.id, {
    x: typeof x === 'number' ? x : undefined,
    y: typeof y === 'number' ? y : undefined,
    w: typeof w === 'number' ? w : undefined,
    h: typeof h === 'number' ? h : undefined,
    z: typeof z === 'number' ? z : undefined,
    data: data && typeof data === 'object' ? data : undefined,
    boardId: typeof boardId === 'string' ? boardId : undefined,
  });
  if (!card) return fail(res, 404, 'Tarjeta no encontrada.');
  res.json({ card });
});

app.delete('/api/cards/:id', (req, res) => {
  if (!deleteCard(req.params.id)) return fail(res, 404, 'Tarjeta no encontrada.');
  res.json({ ok: true });
});

app.post('/api/cards/:id/duplicate', (req, res) => {
  const card = duplicateCard(req.params.id);
  if (!card) return fail(res, 404, 'Tarjeta no encontrada.');
  res.status(201).json({ card });
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return fail(res, 400, 'No se recibió ningún archivo.');
  const originalName = fixName(req.file.originalname);
  const asset = createAsset({
    filename: req.file.filename,
    originalName,
    mime: req.file.mimetype || 'application/octet-stream',
    size: req.file.size,
  });
  res.status(201).json({ asset });
});

app.get('/api/assets/:id', (req, res) => {
  const asset = getAsset(req.params.id);
  if (!asset) return fail(res, 404, 'Archivo no encontrado.');
  const file = path.join(UPLOAD_DIR, asset.filename);
  if (!fs.existsSync(file)) return fail(res, 404, 'Archivo no encontrado en disco.');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  if (req.query.download !== undefined) {
    res.download(file, asset.originalName);
    return;
  }
  res.type(asset.mime);
  res.sendFile(file);
});

app.get('/api/trash', (_req, res) => {
  res.json(listTrash());
});

app.post('/api/trash/restore', (req, res) => {
  const { kind, id } = req.body || {};
  if (kind === 'board') {
    if (!restoreBoard(id)) return fail(res, 404, 'Board no encontrada.');
    return res.json({ ok: true });
  }
  if (kind === 'card') {
    const card = restoreCard(id);
    if (!card) return fail(res, 404, 'Tarjeta no encontrada.');
    return res.json({ ok: true, card });
  }
  fail(res, 400, 'Tipo no válido.');
});

app.delete('/api/trash/:kind/:id', (req, res) => {
  const { kind, id } = req.params;
  if (kind === 'board') {
    if (!purgeBoard(id)) return fail(res, 404, 'Board no encontrada.');
    return res.json({ ok: true });
  }
  if (kind === 'card') {
    if (!purgeCard(id)) return fail(res, 404, 'Tarjeta no encontrada.');
    return res.json({ ok: true });
  }
  fail(res, 400, 'Tipo no válido.');
});

app.get('/api/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ boards: [], cards: [] });
  res.json(searchAll(q));
});

app.post('/api/import/scan', async (req, res, next) => {
  try {
    const { path: folder, depth } = req.body || {};
    if (typeof folder !== 'string' || !folder.trim()) {
      return fail(res, 400, 'Indica una ruta de carpeta.');
    }
    res.json(await scanFolder(folder, Number(depth) || 2));
  } catch (error) {
    next(error);
  }
});

app.post('/api/import', async (req, res, next) => {
  try {
    const { path: folder, boardId, createBoards, depth, imagesOnly, maxFiles } = req.body || {};
    if (typeof folder !== 'string' || !folder.trim()) {
      return fail(res, 400, 'Indica una ruta de carpeta.');
    }
    if (!boardId || !getBoard(boardId)) return fail(res, 400, 'Board de destino no válida.');
    const result = await importFolder({
      path: folder,
      boardId,
      createBoards: createBoards !== false,
      depth: Number(depth) || 2,
      imagesOnly: Boolean(imagesOnly),
      maxFiles: Number(maxFiles) || 300,
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get('/api/link-preview', async (req, res, next) => {
  try {
    const url = String(req.query.url || '');
    if (!url) return fail(res, 400, 'Falta el enlace.');
    res.json(await fetchLinkPreview(url));
  } catch (error) {
    next(error);
  }
});

if (!isProd) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  const dist = path.join(process.cwd(), 'dist');
  app.use(express.static(dist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error);
  if (error?.code === 'LIMIT_FILE_SIZE') {
    return fail(res, 413, 'El archivo supera el límite de 150 MB.');
  }
  fail(res, 500, error?.message || 'Error interno del servidor.');
});

app.listen(PORT, HOST, () => {
  console.log(`\n  notmila listo en http://${HOST}:${PORT}\n`);
});
