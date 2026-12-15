import { useCallback, useEffect, useRef, useState } from 'react';
import { api, humanizeName } from './api';
import type { Board, Card, CardType, ImportResult, LinkPreview } from './types';
import { CARD_COLORS } from './types';
import { BoardCanvas } from './components/BoardCanvas';
import { ImportDialog } from './components/ImportDialog';
import { LinkDialog } from './components/LinkDialog';
import { SearchOverlay } from './components/SearchOverlay';
import { Sidebar } from './components/Sidebar';
import { Toasts, type ToastItem } from './components/Toasts';
import { TrashDialog } from './components/TrashDialog';
import {
  ChevronRight,
  Download,
  FolderPlus,
  Menu,
  Plus,
  Sparkle,
} from './components/Icons';

const CARD_SIZE: Record<CardType, { w: number; h: number }> = {
  note: { w: 300, h: 220 },
  heading: { w: 460, h: 90 },
  todo: { w: 300, h: 260 },
  image: { w: 280, h: 200 },
  link: { w: 320, h: 150 },
  file: { w: 280, h: 96 },
  color: { w: 190, h: 160 },
  board: { w: 270, h: 130 },
  section: { w: 560, h: 380 },
};

const COLOR_PRESETS = [
  { color: '#e2643b', label: 'Terracota' },
  { color: '#7a9e7e', label: 'Salvia' },
  { color: '#c9a227', label: 'Mostaza' },
  { color: '#6f86b8', label: 'Azul' },
  { color: '#a779b8', label: 'Lavanda' },
  { color: '#d17b8f', label: 'Rosa' },
  { color: '#5f9ea0', label: 'Teal' },
  { color: '#8b8175', label: 'Piedra' },
];

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return Boolean(element.closest('input, textarea, select, [contenteditable="true"]'));
}

async function fileImageSize(file: File): Promise<{ w: number; h: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { w: bitmap.width, h: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

export default function App() {
  const [boards, setBoards] = useState<Board[]>([]);
  const [board, setBoard] = useState<Board | null>(null);
  const [path, setPath] = useState<Board[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [selection, setSelection] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [linkAt, setLinkAt] = useState<{ at: { x: number; y: number }; url?: string } | null>(null);
  const [lightbox, setLightbox] = useState<{ assetId: string; caption: string } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [focusCardId, setFocusCardId] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const pendingRef = useRef(new Map<string, Partial<Card>>());
  const timersRef = useRef(new Map<string, number>());
  const titleTimerRef = useRef<number | undefined>(undefined);
  const loadSeq = useRef(0);
  const cardsRef = useRef<Card[]>([]);

  useEffect(() => {
    cardsRef.current = cards;
  }, [cards]);

  const toast = useCallback((message: string) => {
    const id = crypto.randomUUID();
    setToasts((current) => [...current, { id, message }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 3800);
  }, []);

  async function flushCard(id: string) {
    const patch = pendingRef.current.get(id);
    if (!patch) return;
    pendingRef.current.delete(id);
    const timer = timersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    try {
      await api.updateCard(id, patch);
    } catch {
      toast('No se pudo guardar un cambio.');
    }
  }

  function flushAll(): Promise<void[]> {
    return Promise.all(Array.from(pendingRef.current.keys()).map((id) => flushCard(id)));
  }

  async function refreshBoards(): Promise<Board[]> {
    const { boards: fresh } = await api.getBoards();
    setBoards(fresh);
    return fresh;
  }

  async function openBoard(id: string) {
    const seq = ++loadSeq.current;
    if (titleTimerRef.current) commitTitle();
    await flushAll();
    setSelection([]);
    try {
      const data = await api.getBoard(id);
      if (seq !== loadSeq.current) return;
      setBoard(data.board);
      setPath(data.path);
      setCards(data.cards);
      localStorage.setItem('notmila.board', id);
    } catch {
      toast('No se pudo abrir la board.');
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { boards: initial } = await api.getBoards();
        if (cancelled) return;
        setBoards(initial);
        const saved = localStorage.getItem('notmila.board');
        const target = initial.find((entry) => entry.id === saved) || initial[0];
        if (target) {
          const data = await api.getBoard(target.id);
          if (cancelled) return;
          setBoard(data.board);
          setPath(data.path);
          setCards(data.cards);
          localStorage.setItem('notmila.board', target.id);
        }
      } catch {
        toast('No se pudo conectar con el servidor local.');
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patchCard = useCallback(
    (id: string, patch: Partial<Card>, immediate = false) => {
      cardsRef.current = cardsRef.current.map((card) =>
        card.id === id
          ? { ...card, ...patch, data: patch.data ?? card.data }
          : card,
      );
      setCards((current) =>
        current.map((card) =>
          card.id === id
            ? { ...card, ...patch, data: patch.data ?? card.data }
            : card,
        ),
      );
      const previous = pendingRef.current.get(id) || {};
      const merged: Partial<Card> = { ...previous, ...patch };
      if (patch.data) merged.data = patch.data;
      pendingRef.current.set(id, merged);
      const existing = timersRef.current.get(id);
      if (existing) window.clearTimeout(existing);
      if (immediate) {
        flushCard(id);
      } else {
        timersRef.current.set(
          id,
          window.setTimeout(() => flushCard(id), 550),
        );
      }
    },
    [toast],
  );

  async function deleteCards(ids: string[]) {
    if (!ids.length) return;
    const set = new Set(ids);
    setCards((current) => current.filter((card) => !set.has(card.id)));
    setSelection([]);
    for (const id of ids) {
      const timer = timersRef.current.get(id);
      if (timer) window.clearTimeout(timer);
      timersRef.current.delete(id);
      pendingRef.current.delete(id);
      try {
        await api.deleteCard(id);
      } catch {
        toast('No se pudo mover una tarjeta a la papelera.');
      }
    }
    toast(
      ids.length === 1
        ? 'Tarjeta movida a la papelera.'
        : `${ids.length} tarjetas movidas a la papelera.`,
    );
  }

  async function duplicateCard(id: string) {
    try {
      await flushCard(id);
      const { card } = await api.duplicateCard(id);
      setCards((current) => [...current, card]);
      setSelection([card.id]);
    } catch {
      toast('No se pudo duplicar la tarjeta.');
    }
  }

  async function moveCards(ids: string[], targetBoardId: string) {
    if (!ids.length || !board) return;
    await flushAll();
    const moved: string[] = [];
    for (const id of ids) {
      try {
        await api.updateCard(id, { boardId: targetBoardId });
        moved.push(id);
      } catch {
        /* sigue con el resto */
      }
    }
    if (!moved.length) {
      toast('No se pudieron mover las tarjetas.');
      return;
    }
    const set = new Set(moved);
    setCards((current) => current.filter((card) => !set.has(card.id)));
    setSelection([]);
    const target = boards.find((entry) => entry.id === targetBoardId);
    toast(
      moved.length === 1
        ? `Tarjeta movida a “${target?.title || 'otra board'}”.`
        : `${moved.length} tarjetas movidas a “${target?.title || 'otra board'}”.`,
    );
  }

  async function createCard(type: CardType, at?: { x: number; y: number }) {
    if (!board) return;
    if (type === 'link') {
      setLinkAt({ at: at || { x: 200, y: 160 } });
      return;
    }
    const size = CARD_SIZE[type];
    const position = at || { x: 160, y: 160 };
    let data: Record<string, any> = {};
    let childBoard: Board | null = null;

    try {
      if (type === 'note') data = { text: '', color: CARD_COLORS[0] };
      if (type === 'heading') data = { text: '' };
      if (type === 'todo') data = { title: 'Lista', items: [] };
      if (type === 'section') data = { title: 'Sección', color: '#f3e9df' };
      if (type === 'color') {
        const preset = COLOR_PRESETS[Math.floor(Math.random() * COLOR_PRESETS.length)];
        data = { color: preset.color, label: preset.label };
      }
      if (type === 'board') {
        const created = await api.createBoard({ parentId: board.id, title: 'Nueva board' });
        childBoard = created.board;
        data = { boardId: created.board.id };
      }

      const { card } = await api.createCard({
        boardId: board.id,
        type,
        x: Math.round(position.x),
        y: Math.round(position.y),
        w: size.w,
        h: size.h,
        data,
      });

      if (type === 'section') {
        card.z = 0;
        await api.updateCard(card.id, { z: 0 }).catch(() => undefined);
      }
      if (childBoard) setBoards((current) => [...current, childBoard!]);
      setCards((current) => [...current, card]);
      setSelection([card.id]);
      setFocusCardId(card.id);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo crear la tarjeta.');
    }
  }

  async function uploadFiles(files: File[], at?: { x: number; y: number }) {
    if (!board) return;
    const boardId = board.id;
    const start = at || { x: 160, y: 160 };
    const created: Card[] = [];
    let offset = 0;
    for (const file of files) {
      try {
        const { asset } = await api.upload(file);
        const isImage = asset.mime.startsWith('image/');
        let w = 280;
        let h = 200;
        if (isImage) {
          const dims = await fileImageSize(file);
          if (dims && dims.w > 0) {
            h = Math.max(150, Math.min(400, Math.round((w * dims.h) / dims.w)));
          }
        } else {
          h = 96;
        }
        const { card } = await api.createCard({
          boardId,
          type: isImage ? 'image' : 'file',
          x: Math.round(start.x + offset),
          y: Math.round(start.y + offset),
          w,
          h,
          data: isImage
            ? { assetId: asset.id, caption: humanizeName(asset.originalName), fit: 'cover' }
            : {
                assetId: asset.id,
                name: asset.originalName,
                size: asset.size,
                mime: asset.mime,
              },
        });
        created.push(card);
        offset += 26;
      } catch (error) {
        toast(error instanceof Error ? error.message : `No se pudo subir ${file.name}.`);
      }
    }
    if (created.length) {
      setCards((current) => [...current, ...created]);
      setSelection(created.map((card) => card.id));
      toast(
        created.length === 1
          ? 'Archivo añadido al lienzo.'
          : `${created.length} archivos añadidos al lienzo.`,
      );
    }
  }

  async function uploadPaths(paths: string[], at?: { x: number; y: number }) {
    if (!board) return;
    const boardId = board.id;
    const start = at || { x: 160, y: 160 };
    const created: Card[] = [];
    let offset = 0;
    for (const path of paths) {
      try {
        const { asset, width, height } = await api.uploadPath(path);
        const isImage = asset.mime.startsWith('image/');
        let w = 280;
        let h = 200;
        if (isImage) {
          if (width && height) {
            h = Math.max(150, Math.min(400, Math.round((w * height) / width)));
          }
        } else {
          h = 96;
        }
        const data = isImage
          ? {
              assetId: asset.id,
              caption: humanizeName(asset.originalName),
              fit: 'cover',
              ...(width && height ? { naturalW: width, naturalH: height } : {}),
            }
          : {
              assetId: asset.id,
              name: asset.originalName,
              size: asset.size,
              mime: asset.mime,
            };
        const { card } = await api.createCard({
          boardId,
          type: isImage ? 'image' : 'file',
          x: Math.round(start.x + offset),
          y: Math.round(start.y + offset),
          w,
          h,
          data,
        });
        created.push(card);
        offset += 26;
      } catch (error) {
        toast(
          error instanceof Error
            ? error.message
            : `No se pudo añadir ${path.split('/').pop() || 'el archivo'}.`,
        );
      }
    }
    if (created.length) {
      setCards((current) => [...current, ...created]);
      setSelection(created.map((card) => card.id));
      toast(
        created.length === 1
          ? 'Archivo añadido al lienzo.'
          : `${created.length} archivos añadidos al lienzo.`,
      );
    }
  }

  async function addLink(preview: LinkPreview) {
    if (!board) return;
    const at = linkAt?.at || { x: 200, y: 160 };
    try {
      const { card } = await api.createCard({
        boardId: board.id,
        type: 'link',
        x: Math.round(at.x),
        y: Math.round(at.y),
        w: CARD_SIZE.link.w,
        h: CARD_SIZE.link.h,
        data: {
          url: preview.url,
          title: preview.title,
          description: preview.description,
          image: preview.image,
          siteName: preview.siteName,
        },
      });
      setCards((current) => [...current, card]);
      setSelection([card.id]);
      setLinkAt(null);
      toast('Enlace añadido.');
    } catch {
      toast('No se pudo añadir el enlace.');
    }
  }

  async function createBoard(parentId: string | null) {
    try {
      const { board: created } = await api.createBoard({
        parentId,
        title: 'Nueva board',
      });
      await refreshBoards();
      await openBoard(created.id);
      setSidebarOpen(false);
    } catch {
      toast('No se pudo crear la board.');
    }
  }

  async function changeBoardColor(id: string, color: string) {
    setBoards((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, color } : entry)),
    );
    setPath((current) => current.map((entry) => (entry.id === id ? { ...entry, color } : entry)));
    setBoard((current) => (current?.id === id ? { ...current, color } : current));
    try {
      await api.updateBoard(id, { color });
    } catch {
      toast('No se pudo cambiar el color de la board.');
    }
  }

  async function renameBoard(id: string, title: string) {
    const clean = title.trim();
    if (!clean) return;
    setBoards((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, title: clean } : entry)),
    );
    setPath((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, title: clean } : entry)),
    );
    setBoard((current) => (current?.id === id ? { ...current, title: clean } : current));
    try {
      await api.updateBoard(id, { title: clean });
    } catch {
      toast('No se pudo renombrar la board.');
    }
  }

  async function deleteBoard(id: string) {
    const target = boards.find((entry) => entry.id === id);
    if (!target) return;
    if (!window.confirm(`¿Mover “${target.title}” y su contenido a la papelera?`)) return;
    try {
      await api.deleteBoard(id);
      const fresh = await refreshBoards();
      if (path.some((entry) => entry.id === id)) {
        const fallbackId =
          (target.parentId && fresh.some((entry) => entry.id === target.parentId)
            ? target.parentId
            : fresh[0]?.id) || null;
        if (fallbackId) await openBoard(fallbackId);
        else {
          setBoard(null);
          setPath([]);
          setCards([]);
        }
      }
      toast('Board movida a la papelera.');
    } catch {
      toast('No se pudo eliminar la board.');
    }
  }

  function changeTitle(value: string) {
    if (!board) return;
    const id = board.id;
    setBoard((current) => (current ? { ...current, title: value } : current));
    setBoards((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, title: value } : entry)),
    );
    setPath((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, title: value } : entry)),
    );
    if (titleTimerRef.current) window.clearTimeout(titleTimerRef.current);
    titleTimerRef.current = window.setTimeout(() => {
      titleTimerRef.current = undefined;
      api
        .updateBoard(id, { title: value.trim() || 'Sin título' })
        .catch(() => toast('No se pudo guardar el título.'));
    }, 450);
  }

  function commitTitle() {
    if (!board) return;
    if (titleTimerRef.current) {
      window.clearTimeout(titleTimerRef.current);
      titleTimerRef.current = undefined;
    }
    const title = board.title.trim() || 'Sin título';
    if (!board.title.trim()) {
      setBoard((current) => (current ? { ...current, title } : current));
      setBoards((current) =>
        current.map((entry) => (entry.id === board.id ? { ...entry, title } : entry)),
      );
      setPath((current) =>
        current.map((entry) => (entry.id === board.id ? { ...entry, title } : entry)),
      );
    }
    api
      .updateBoard(board.id, { title })
      .catch(() => toast('No se pudo guardar el título.'));
  }

  useEffect(() => {
    const flushOnLeave = () => {
      for (const [id, patch] of pendingRef.current) {
        fetch(`/api/cards/${id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(patch),
          keepalive: true,
        }).catch(() => undefined);
      }
      pendingRef.current.clear();
      if (titleTimerRef.current && board) {
        window.clearTimeout(titleTimerRef.current);
        titleTimerRef.current = undefined;
        fetch(`/api/boards/${board.id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: board.title.trim() || 'Sin título' }),
          keepalive: true,
        }).catch(() => undefined);
      }
    };
    window.addEventListener('pagehide', flushOnLeave);
    return () => window.removeEventListener('pagehide', flushOnLeave);
  }, [board]);

  async function handleImported(result: ImportResult) {
    setImportOpen(false);
    await refreshBoards();
    const summary = `${result.boardsCreated} board${result.boardsCreated === 1 ? '' : 's'} y ${
      result.cardsCreated
    } tarjeta${result.cardsCreated === 1 ? '' : 's'} importadas.`;
    toast(result.truncated ? `${summary} Se alcanzó el límite de archivos.` : summary);
    if (result.createdBoardIds.length > 0) {
      await openBoard(result.createdBoardIds[0]);
    } else if (board) {
      await openBoard(board.id);
    }
    setFitSignal((current) => current + 1);
  }

  async function handleTrashChanged() {
    await flushAll();
    const fresh = await refreshBoards();
    if (board && fresh.some((entry) => entry.id === board.id)) {
      try {
        const data = await api.getBoard(board.id);
        setBoard(data.board);
        setPath(data.path);
        setCards(data.cards);
      } catch {
        /* ignore */
      }
    }
  }

  async function exportBoard() {
    if (!board) return;
    try {
      await flushAll();
      const data = await api.getBoard(board.id);
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${board.title.replace(/[^\w\- ]+/g, '').trim() || 'board'}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast('Board exportada como JSON.');
    } catch {
      toast('No se pudo exportar la board.');
    }
  }

  function openSearchCard(boardId: string, cardId: string) {
    setSelection([cardId]);
    if (board?.id === boardId) {
      setFocusCardId(cardId);
    } else {
      openBoard(boardId).then(() => {
        setFocusCardId(cardId);
        setSelection([cardId]);
      });
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (event.key === 'Escape') {
        setSearchOpen(false);
        setImportOpen(false);
        setTrashOpen(false);
        setLinkAt(null);
        setLightbox(null);
        setSidebarOpen(false);
        setSelection([]);
        return;
      }
      if (isTypingTarget(event.target)) return;
      if (
        selection.length &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) &&
        !document.querySelector('.overlay, .search-overlay, .lightbox')
      ) {
        event.preventDefault();
        const step = event.shiftKey ? 1 : 8;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        for (const id of selection) {
          const card = cardsRef.current.find((entry) => entry.id === id);
          if (card) patchCard(id, { x: card.x + dx, y: card.y + dy });
        }
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selection.length) {
        event.preventDefault();
        deleteCards(selection);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        setSelection(cards.map((card) => card.id));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, cards]);

  if (!ready) {
    return (
      <div className="boot">
        <div className="boot-mark">n</div>
        <p>Cargando tu espacio…</p>
      </div>
    );
  }

  return (
    <div className="app">
      <Sidebar
        boards={boards}
        activeId={board?.id ?? null}
        path={path}
        open={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onOpen={openBoard}
        onCreateBoard={createBoard}
        onDeleteBoard={deleteBoard}
        onRenameBoard={renameBoard}
        onSearch={() => setSearchOpen(true)}
        onImport={() => setImportOpen(true)}
        onTrash={() => setTrashOpen(true)}
      />

      <main className="main">
        {board ? (
          <>
            <header className="topbar">
              <button
                type="button"
                className="mobile-menu"
                onClick={() => setSidebarOpen(true)}
                title="Abrir menú"
              >
                <Menu size={18} />
              </button>
              <div className="topbar-left">
                <nav className="breadcrumbs">
                  {path.slice(0, -1).map((entry) => (
                    <span className="crumb-wrap" key={entry.id}>
                      <button type="button" className="crumb" onClick={() => openBoard(entry.id)}>
                        {entry.title}
                      </button>
                      <ChevronRight size={11} />
                    </span>
                  ))}
                  <span className="crumb current">{board.title}</span>
                </nav>
                <input
                  className="board-title-input"
                  value={board.title}
                  spellCheck={false}
                  aria-label="Título de la board"
                  onChange={(event) => changeTitle(event.target.value)}
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={commitTitle}
                />
              </div>
              <div className="topbar-spacer" />
              <div className="top-actions">
                <button type="button" className="btn" onClick={() => setImportOpen(true)}>
                  <FolderPlus size={15} />
                  <span className="btn-label">Importar carpeta</span>
                </button>
                <button
                  type="button"
                  className="btn icon"
                  title="Exportar board (JSON)"
                  onClick={exportBoard}
                >
                  <Download size={16} />
                </button>
              </div>
            </header>

            <BoardCanvas
              boardId={board.id}
              cards={cards}
              boards={boards}
              selection={selection}
              focusCardId={focusCardId}
              fitSignal={fitSignal}
              onFocusHandled={() => setFocusCardId(null)}
              onSelectionChange={setSelection}
              onPatchCard={patchCard}
              onPatchBoard={changeBoardColor}
              onDeleteCards={deleteCards}
              onDuplicateCard={duplicateCard}
              onMoveCards={moveCards}
              onCreateCard={createCard}
              onCreateLink={(at) => setLinkAt({ at })}
              onOpenBoard={openBoard}
              onUploadFiles={uploadFiles}
              onUploadPaths={uploadPaths}
              onDropUrl={(url, at) => setLinkAt({ at, url })}
              onImport={() => setImportOpen(true)}
              onLightbox={(assetId, caption) => setLightbox({ assetId, caption })}
              onToast={toast}
            />
          </>
        ) : (
          <div className="no-board">
            <div className="no-board-card">
              <div className="empty-icon">
                <Sparkle size={24} />
              </div>
              <h1>Empieza con una board</h1>
              <p>
                Las boards son lienzos para tus ideas. Dentro puedes crear sub-boards para separar
                proyectos, referencias o moodboards.
              </p>
              <button type="button" className="btn solid" onClick={() => createBoard(null)}>
                <Plus size={16} /> Crear mi primera board
              </button>
            </div>
          </div>
        )}
      </main>

      {searchOpen && (
        <SearchOverlay
          onClose={() => setSearchOpen(false)}
          onOpenBoard={(id) => {
            setSearchOpen(false);
            openBoard(id);
          }}
          onOpenCard={(boardId, cardId) => {
            setSearchOpen(false);
            openSearchCard(boardId, cardId);
          }}
        />
      )}

      {importOpen && board && (
        <ImportDialog
          boardId={board.id}
          boardTitle={board.title}
          onClose={() => setImportOpen(false)}
          onImported={handleImported}
        />
      )}

      {trashOpen && (
        <TrashDialog
          onClose={() => setTrashOpen(false)}
          onChanged={handleTrashChanged}
          onToast={toast}
        />
      )}

      {linkAt && (
        <LinkDialog
          initialUrl={linkAt.url}
          onClose={() => setLinkAt(null)}
          onAdd={addLink}
        />
      )}

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <button
            type="button"
            className="lightbox-close"
            onClick={() => setLightbox(null)}
            title="Cerrar"
          >
            ×
          </button>
          <img
            src={`/api/assets/${lightbox.assetId}`}
            alt={lightbox.caption}
            onClick={(event) => event.stopPropagation()}
          />
          <div className="lightbox-caption">{lightbox.caption}</div>
        </div>
      )}

      <Toasts items={toasts} />
    </div>
  );
}
