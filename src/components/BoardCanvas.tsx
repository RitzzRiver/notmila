import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { BOARD_COLORS, CARD_COLORS, type Board, type Card, type CardType } from '../types';
import { isDesktop } from '../api';
import { CardView, contrastText } from './CardView';
import {
  BoardIcon,
  Heading,
  Image as ImageIcon,
  Link as LinkIcon,
  Maximize,
  Note,
  Palette,
  Section,
  Todo,
  ZoomIn,
  ZoomOut,
} from './Icons';

interface Point {
  x: number;
  y: number;
}

interface BoardCanvasProps {
  boardId: string;
  cards: Card[];
  boards: Board[];
  selection: string[];
  focusCardId: string | null;
  fitSignal?: number;
  onFocusHandled: () => void;
  onSelectionChange: (ids: string[]) => void;
  onPatchCard: (id: string, patch: Partial<Card>, immediate?: boolean) => void;
  onPatchBoard: (id: string, color: string) => void;
  onDeleteCards: (ids: string[]) => void;
  onDuplicateCard: (id: string) => void;
  onMoveCards: (ids: string[], boardId: string) => void;
  onCreateCard: (type: CardType, at?: Point) => void;
  onCreateLink: (at: Point) => void;
  onOpenBoard: (id: string) => void;
  onUploadFiles: (files: File[], at?: Point) => void;
  onUploadPaths: (paths: string[], at?: Point) => void;
  onDropUrl: (url: string, at: Point) => void;
  onImport: () => void;
  onLightbox: (assetId: string, caption: string) => void;
  onToast: (message: string) => void;
}

interface MoveOrigin {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_W = 150;
const MIN_H = 80;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return Boolean(element.closest('input, textarea, select, button, [contenteditable="true"]'));
}

export function BoardCanvas({
  boardId,
  cards,
  boards,
  selection,
  focusCardId,
  fitSignal = 0,
  onFocusHandled,
  onSelectionChange,
  onPatchCard,
  onPatchBoard,
  onDeleteCards,
  onDuplicateCard,
  onMoveCards,
  onCreateCard,
  onCreateLink,
  onOpenBoard,
  onUploadFiles,
  onUploadPaths,
  onDropUrl,
  onImport,
  onLightbox,
  onToast,
}: BoardCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ x: 0, y: 0, z: 1 });
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [transient, setTransient] = useState<Record<string, MoveOrigin>>({});
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(
    null,
  );
  const [spaceDown, setSpaceDown] = useState(false);
  const spaceRef = useRef(false);
  const [palette, setPalette] = useState<{ cardId: string; x: number; y: number } | null>(null);
  const [moveMenu, setMoveMenu] = useState<{ cardId: string; x: number; y: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const fitView = () => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    if (!cards.length) {
      setView({ x: rect.width / 2 - 260, y: 100, z: 1 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const card of cards) {
      minX = Math.min(minX, card.x);
      minY = Math.min(minY, card.y);
      maxX = Math.max(maxX, card.x + card.w);
      maxY = Math.max(maxY, card.y + card.h);
    }
    const padding = 120;
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    const minFit = rect.width < 640 ? 0.55 : 0.2;
    const natural = Math.min((rect.width - padding) / bw, (rect.height - padding) / bh, 1);
    const z = clamp(natural, minFit, 1);
    if (z > natural + 0.001) {
      const edge = 24;
      setView({ x: edge - minX * z, y: edge - minY * z, z });
      return;
    }
    setView({
      x: (rect.width - bw * z) / 2 - minX * z,
      y: (rect.height - bh * z) / 2 - minY * z,
      z,
    });
  };

  useEffect(() => {
    setTransient({});
    setMarquee(null);
    setPalette(null);
    setMoveMenu(null);
    const frame = requestAnimationFrame(fitView);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, fitSignal]);

  const zoomBy = (delta: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setView((current) => {
      const z = clamp(current.z + delta, 0.2, 2.5);
      const wx = (cx - current.x) / current.z;
      const wy = (cy - current.y) / current.z;
      return { x: cx - wx * z, y: cy - wy * z, z };
    });
  };

  useEffect(() => {
    if (!focusCardId) return;
    const card = cards.find((entry) => entry.id === focusCardId);
    const wrap = wrapRef.current;
    if (card && wrap) {
      const rect = wrap.getBoundingClientRect();
      const z = viewRef.current.z;
      setView({
        x: rect.width / 2 - (card.x + card.w / 2) * z,
        y: rect.height / 2 - (card.y + card.h / 2) * z,
        z,
      });
    }
    onFocusHandled();
  }, [focusCardId, cards, onFocusHandled]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const cx = event.clientX - rect.left;
      const cy = event.clientY - rect.top;
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.0024);
        setView((current) => {
          const z = clamp(current.z * factor, 0.2, 2.5);
          const wx = (cx - current.x) / current.z;
          const wy = (cy - current.y) / current.z;
          return { x: cx - wx * z, y: cy - wy * z, z };
        });
      } else {
        setView((current) => ({
          ...current,
          x: current.x - event.deltaX,
          y: current.y - event.deltaY,
        }));
      }
    };
    wrap.addEventListener('wheel', onWheel, { passive: false });
    return () => wrap.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || isTypingTarget(event.target)) return;
      event.preventDefault();
      spaceRef.current = true;
      setSpaceDown(true);
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      spaceRef.current = false;
      setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  useEffect(() => {
    if (!palette) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('.palette-pop')) setPalette(null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [palette]);

  useEffect(() => {
    if (!moveMenu) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (!target.closest('.move-pop')) setMoveMenu(null);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [moveMenu]);

  const screenToWorld = (clientX: number, clientY: number): Point => {
    const rect = wrapRef.current?.getBoundingClientRect();
    const current = viewRef.current;
    return {
      x: ((clientX - (rect?.left || 0)) - current.x) / current.z,
      y: ((clientY - (rect?.top || 0)) - current.y) / current.z,
    };
  };

  const centerWorld = (w = 280, h = 200): Point => {
    const rect = wrapRef.current?.getBoundingClientRect();
    const current = viewRef.current;
    if (!rect) return { x: 200, y: 160 };
    return {
      x: (rect.width / 2 - current.x) / current.z - w / 2,
      y: (rect.height / 2 - current.y) / current.z - h / 2,
    };
  };

  const freeSpot = (w = 280, h = 200): Point => {
    const start = centerWorld(w, h);
    let x = start.x;
    let y = start.y;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const overlaps = cards.some(
        (card) =>
          card.type !== 'section' &&
          x < card.x + card.w + 16 &&
          x + w + 16 > card.x &&
          y < card.y + card.h + 16 &&
          y + h + 16 > card.y,
      );
      if (!overlaps) break;
      x += 34;
      y += 34;
    }
    return { x, y };
  };

  const pickImages = async () => {
    if (!isDesktop()) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        multiple: true,
        title: 'Añadir imágenes al lienzo',
        filters: [
          {
            name: 'Imágenes',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp'],
          },
        ],
      });
      const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
      if (paths.length) onUploadPaths(paths, freeSpot());
    } catch {
      /* el usuario canceló o el diálogo no está disponible */
    }
  };

  const addWindowGesture = (
    onMove: (event: PointerEvent) => void,
    onUp: (event: PointerEvent) => void,
  ) => {
    const move = (event: PointerEvent) => {
      event.preventDefault();
      onMove(event);
    };
    const up = (event: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      onUp(event);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const handleCardPointerDown = (event: ReactPointerEvent, card: Card) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, button, a, .no-drag, .resize-handle')) return;
    event.stopPropagation();

    let ids: string[];
    if (event.shiftKey) {
      if (selection.includes(card.id)) {
        onSelectionChange(selection.filter((id) => id !== card.id));
        return;
      }
      ids = [...selection, card.id];
    } else {
      ids = selection.includes(card.id) ? selection : [card.id];
    }
    onSelectionChange(ids);

    if (card.type !== 'section') {
      const topZ = cards.reduce(
        (max, entry) => (entry.type === 'section' ? max : Math.max(max, entry.z)),
        0,
      );
      const groupTop = cards.reduce(
        (max, entry) => (ids.includes(entry.id) ? Math.max(max, entry.z) : max),
        0,
      );
      if (groupTop < topZ) {
        const offset = topZ - groupTop + 1;
        for (const id of ids) {
          const target = cards.find((entry) => entry.id === id);
          if (target) onPatchCard(id, { z: target.z + offset }, true);
        }
      }
    }

    const originals: MoveOrigin[] = cards
      .filter((entry) => ids.includes(entry.id))
      .map((entry) => ({ id: entry.id, x: entry.x, y: entry.y, w: entry.w, h: entry.h }));
    const startX = event.clientX;
    const startY = event.clientY;
    const zoom = viewRef.current.z;
    let moved = false;

    const compute = (clientX: number, clientY: number, snap: boolean) => {
      const dx = (clientX - startX) / zoom;
      const dy = (clientY - startY) / zoom;
      const positions: Record<string, MoveOrigin> = {};
      for (const origin of originals) {
        let x = origin.x + dx;
        let y = origin.y + dy;
        if (snap) {
          x = Math.round(x / 8) * 8;
          y = Math.round(y / 8) * 8;
        }
        positions[origin.id] = { ...origin, x: Math.round(x), y: Math.round(y) };
      }
      return positions;
    };

    addWindowGesture(
      (moveEvent) => {
        if (
          Math.abs(moveEvent.clientX - startX) > 2 ||
          Math.abs(moveEvent.clientY - startY) > 2
        ) {
          moved = true;
        }
        setTransient(compute(moveEvent.clientX, moveEvent.clientY, !moveEvent.altKey));
      },
      (upEvent) => {
        if (moved) {
          const positions = compute(upEvent.clientX, upEvent.clientY, !upEvent.altKey);
          for (const origin of originals) {
            const next = positions[origin.id];
            if (next && (next.x !== origin.x || next.y !== origin.y)) {
              onPatchCard(origin.id, { x: next.x, y: next.y }, true);
            }
          }
        }
        setTransient({});
      },
    );
  };

  const handleResizeStart = (event: ReactPointerEvent, card: Card) => {
    if (event.button !== 0) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const zoom = viewRef.current.z;
    const base = { id: card.id, x: card.x, y: card.y, w: card.w, h: card.h };

    const compute = (clientX: number, clientY: number) => ({
      id: card.id,
      x: base.x,
      y: base.y,
      w: Math.max(MIN_W, Math.round((base.w + (clientX - startX) / zoom) / 4) * 4),
      h: Math.max(MIN_H, Math.round((base.h + (clientY - startY) / zoom) / 4) * 4),
    });

    setTransient({ [card.id]: base });
    addWindowGesture(
      (moveEvent) => {
        setTransient({ [card.id]: compute(moveEvent.clientX, moveEvent.clientY) });
      },
      (upEvent) => {
        const next = compute(upEvent.clientX, upEvent.clientY);
        if (next.w !== base.w || next.h !== base.h) {
          onPatchCard(card.id, { w: next.w, h: next.h }, true);
        }
        setTransient({});
      },
    );
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('.card')) return;
    if (target.closest('.canvas-toolbar, .zoom-controls, .palette-pop, .empty-state')) return;

    if (event.button === 1 || spaceRef.current) {
      const startX = event.clientX;
      const startY = event.clientY;
      const base = viewRef.current;
      addWindowGesture(
        (moveEvent) => {
          setView({
            x: base.x + (moveEvent.clientX - startX),
            y: base.y + (moveEvent.clientY - startY),
            z: base.z,
          });
        },
        () => undefined,
      );
      return;
    }
    if (event.button !== 0) return;

    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const start = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const baseSelection = event.shiftKey ? selection : [];
    onSelectionChange(baseSelection);
    setMarquee({ x0: start.x, y0: start.y, x1: start.x, y1: start.y });

    addWindowGesture(
      (moveEvent) => {
        setMarquee({
          x0: start.x,
          y0: start.y,
          x1: moveEvent.clientX - rect.left,
          y1: moveEvent.clientY - rect.top,
        });
      },
      (upEvent) => {
        const end = { x: upEvent.clientX - rect.left, y: upEvent.clientY - rect.top };
        const width = Math.abs(end.x - start.x);
        const height = Math.abs(end.y - start.y);
        if (width > 4 || height > 4) {
          const current = viewRef.current;
          const left = (Math.min(start.x, end.x) - current.x) / current.z;
          const top = (Math.min(start.y, end.y) - current.y) / current.z;
          const right = (Math.max(start.x, end.x) - current.x) / current.z;
          const bottom = (Math.max(start.y, end.y) - current.y) / current.z;
          const hits = cards
            .filter(
              (card) =>
                card.x + card.w > left &&
                card.x < right &&
                card.y + card.h > top &&
                card.y < bottom,
            )
            .map((card) => card.id);
          onSelectionChange(Array.from(new Set([...baseSelection, ...hits])));
        }
        setMarquee(null);
      },
    );
  };

  const handleDoubleClick = (event: ReactMouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('.card, .canvas-toolbar, .zoom-controls, .empty-state')) return;
    const world = screenToWorld(event.clientX, event.clientY);
    onCreateCard('note', { x: world.x - 140, y: world.y - 90 });
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsDraggingFile(false);
    const world = screenToWorld(event.clientX, event.clientY);
    const at = { x: world.x - 130, y: world.y - 90 };
    const files = Array.from(event.dataTransfer.files);
    if (files.length) {
      onUploadFiles(files, at);
      return;
    }
    const url = event.dataTransfer.getData('text/uri-list') || event.dataTransfer.getData('text/plain');
    if (url?.trim()) onDropUrl(url.trim(), at);
  };

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isTypingTarget(event.target)) return;
      const files = Array.from(event.clipboardData?.files || []);
      if (files.length) {
        event.preventDefault();
        onUploadFiles(files, freeSpot());
        return;
      }
      const text = event.clipboardData?.getData('text/plain')?.trim();
      if (!text) return;
      if (/^https?:\/\/\S+$/i.test(text)) {
        event.preventDefault();
        onDropUrl(text, freeSpot());
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onUploadFiles, onDropUrl]);

  const openPalette = (event: ReactMouseEvent, card: Card) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setMoveMenu(null);
    setPalette({
      cardId: card.id,
      x: Math.min(rect.left, window.innerWidth - 210),
      y: Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 232)),
    });
  };

  const openMoveMenu = (event: ReactMouseEvent, card: Card) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setPalette(null);
    setMoveMenu({
      cardId: card.id,
      x: Math.min(rect.left, window.innerWidth - 250),
      y: Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 330)),
    });
  };

  const moveCard = moveMenu ? cards.find((card) => card.id === moveMenu.cardId) : null;
  const moveTargets = boards.filter((board) => board.id !== boardId);

  const paletteCard = palette ? cards.find((card) => card.id === palette.cardId) : null;
  const paletteBoard =
    paletteCard?.type === 'board'
      ? boards.find((board) => board.id === paletteCard.data.boardId)
      : undefined;
  const paletteColors = paletteCard?.type === 'board' ? BOARD_COLORS : CARD_COLORS;
  const paletteCurrent =
    paletteCard?.type === 'board' ? paletteBoard?.color : paletteCard?.data.color;
  const selectedSet = new Set(selection);
  const childrenCount = (parentId: string) => boards.filter((board) => board.parentId === parentId).length;

  return (
    <div
      className={`canvas-wrap ${spaceDown ? 'is-panning' : ''} ${isDraggingFile ? 'is-dropping' : ''}`}
      ref={wrapRef}
      onPointerDown={handleCanvasPointerDown}
      onDoubleClick={handleDoubleClick}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setIsDraggingFile(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsDraggingFile(false);
        }
      }}
      onDrop={handleDrop}
      onDragStart={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest('.card')) event.preventDefault();
      }}
    >
      <div
        className="canvas-world"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}
      >
        <div className="canvas-grid" />
        {cards.map((card) => (
          <CardView
            key={card.id}
            card={card}
            selected={selectedSet.has(card.id)}
            transient={transient[card.id]}
            boardTitle={
              card.type === 'board' ? boards.find((board) => board.id === card.data.boardId)?.title : undefined
            }
            boardColor={
              card.type === 'board' ? boards.find((board) => board.id === card.data.boardId)?.color : undefined
            }
            childCount={card.type === 'board' ? childrenCount(card.data.boardId) : 0}
            onPointerDown={handleCardPointerDown}
            onResizeStart={handleResizeStart}
            onPatch={onPatchCard}
            onDelete={(id) => onDeleteCards([id])}
            onDuplicate={onDuplicateCard}
            onOpenMove={openMoveMenu}
            onOpenBoard={onOpenBoard}
            onOpenPalette={openPalette}
            onLightbox={onLightbox}
            onToast={onToast}
          />
        ))}
      </div>

      {marquee && (
        <div
          className="marquee"
          style={{
            left: Math.min(marquee.x0, marquee.x1),
            top: Math.min(marquee.y0, marquee.y1),
            width: Math.abs(marquee.x1 - marquee.x0),
            height: Math.abs(marquee.y1 - marquee.y0),
          }}
        />
      )}

      {cards.length === 0 && (
        <div className="empty-state">
          <div className="empty-card">
            <div className="empty-icon">
              <Sparkles />
            </div>
            <h2>Un lienzo en blanco</h2>
            <p>
              Suelta imágenes, pega enlaces o crea tu primera nota. También puedes importar una
              carpeta y convertir cada subcarpeta en una board.
            </p>
            <div className="empty-actions">
              <button className="btn solid" onClick={() => onCreateCard('note', freeSpot())}>
                <Note size={15} /> Crear una nota
              </button>
              <button className="btn" onClick={onImport}>
                <FolderPlusIcon /> Importar carpeta
              </button>
            </div>
            <div className="empty-hint">Doble clic en cualquier punto para escribir una idea</div>
          </div>
        </div>
      )}

      <div className="canvas-toolbar">
        <button className="tool-btn" onClick={() => onCreateCard('note', freeSpot())}>
          <Note size={18} />
          <span>Nota</span>
        </button>
        <button className="tool-btn" onClick={() => onCreateCard('heading', freeSpot(420, 90))}>
          <Heading size={18} />
          <span>Título</span>
        </button>
        <button className="tool-btn" onClick={() => onCreateCard('todo', freeSpot(300, 250))}>
          <Todo size={18} />
          <span>Tarea</span>
        </button>
        <span className="tool-sep" />
        <button className="tool-btn" onClick={pickImages}>
          <ImageIcon size={18} />
          <span>Imagen</span>
        </button>
        <button className="tool-btn" onClick={() => onCreateLink(freeSpot(300, 150))}>
          <LinkIcon size={18} />
          <span>Enlace</span>
        </button>
        <button className="tool-btn" onClick={() => onCreateCard('color', freeSpot(190, 160))}>
          <Palette size={18} />
          <span>Color</span>
        </button>
        <span className="tool-sep" />
        <button className="tool-btn" onClick={() => onCreateCard('section', freeSpot(540, 380))}>
          <Section size={18} />
          <span>Sección</span>
        </button>
        <button className="tool-btn" onClick={() => onCreateCard('board', freeSpot(270, 130))}>
          <BoardIcon size={18} />
          <span>Board</span>
        </button>
      </div>

      <div className="zoom-controls">
        <button
          className="zoom-btn"
          title="Alejar"
          onClick={() => zoomBy(-0.1)}
        >
          <ZoomOut size={15} />
        </button>
        <button className="zoom-value" title="Ajustar a la pantalla" onClick={fitView}>
          {Math.round(view.z * 100)}%
        </button>
        <button
          className="zoom-btn"
          title="Acercar"
          onClick={() => zoomBy(0.1)}
        >
          <ZoomIn size={15} />
        </button>
        <button className="zoom-btn" title="Ajustar" onClick={fitView}>
          <Maximize size={15} />
        </button>
      </div>

      <div className="canvas-hint">
        <span>Espacio + arrastrar para mover</span>
        <span>⌘/Ctrl + rueda para zoom</span>
        <span>Doble clic para una nota</span>
      </div>

      {isDraggingFile && <div className="drop-overlay">Suelta para añadir al lienzo</div>}

      {palette && paletteCard && (
        <div className="palette-pop" style={{ left: palette.x, top: palette.y }}>
          <div className="palette-label">
            {paletteCard.type === 'board' ? 'Color de la board' : 'Color de la tarjeta'}
          </div>
          <div className="palette-grid">
            {paletteColors.map((color) => (
              <button
                key={color}
                className="palette-swatch"
                style={{ background: color, color: contrastText(color) }}
                title={color}
                onClick={() => {
                  if (paletteCard.type === 'board' && paletteCard.data.boardId) {
                    onPatchBoard(paletteCard.data.boardId, color);
                  } else {
                    onPatchCard(paletteCard.id, {
                      data: { ...paletteCard.data, color },
                    });
                  }
                  setPalette(null);
                }}
              >
                {paletteCurrent === color ? '✓' : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {moveMenu && moveCard && (
        <div className="move-pop" style={{ left: moveMenu.x, top: moveMenu.y }}>
          <div className="palette-label">Mover a…</div>
          <div className="move-list">
            {moveTargets.map((board) => (
              <button
                key={board.id}
                type="button"
                className="move-option"
                onClick={() => {
                  const ids = selection.includes(moveCard.id) ? selection : [moveCard.id];
                  onMoveCards(ids, board.id);
                  setMoveMenu(null);
                }}
              >
                <span className="dot" style={{ background: board.color }} />
                <span className="move-name">{board.title}</span>
              </button>
            ))}
            {moveTargets.length === 0 && (
              <div className="move-empty">No hay otras boards. Crea una primero.</div>
            )}
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          if (files.length) onUploadFiles(files, freeSpot());
          event.target.value = '';
        }}
      />
    </div>
  );
}

function Sparkles() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5Z" />
      <path d="M18.5 16.5c.3 1.7 1.3 2.7 3 3-1.7.3-2.7 1.3-3 3-.3-1.7-1.3-2.7-3-3 1.7-.3 2.7-1.3 3-3Z" />
    </svg>
  );
}

function FolderPlusIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <path d="M3.5 7.5c0-1 .7-1.7 1.7-1.7h4l2 2.2h7.6c1 0 1.7.7 1.7 1.7v8.1c0 1-.7 1.7-1.7 1.7H5.2c-1 0-1.7-.7-1.7-1.7V7.5Z" />
      <path d="M12 11v5M9.5 13.5h5" />
    </svg>
  );
}
