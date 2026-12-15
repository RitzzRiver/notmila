import { memo, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent } from 'react';
import { assetUrl, formatBytes, openExternal } from '../api';
import { CARD_COLORS, type Card } from '../types';
import {
  ArrowRight,
  BoardIcon,
  Copy,
  Download,
  External,
  FileIcon,
  Folder,
  Maximize,
  Palette,
  Plus,
  Trash,
} from './Icons';

interface CardViewProps {
  card: Card;
  selected: boolean;
  transient?: { x: number; y: number; w: number; h: number };
  boardTitle?: string;
  boardColor?: string;
  childCount?: number;
  onPointerDown: (event: PointerEvent, card: Card) => void;
  onResizeStart: (event: PointerEvent, card: Card) => void;
  onPatch: (id: string, patch: Partial<Card>) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onOpenMove: (event: ReactMouseEvent, card: Card) => void;
  onOpenBoard: (id: string) => void;
  onOpenPalette: (event: ReactMouseEvent, card: Card) => void;
  onLightbox: (assetId: string, caption: string) => void;
  onToast: (message: string) => void;
}

export function contrastText(hex: string): string {
  const value = hex.replace('#', '');
  if (value.length !== 6) return '#23211e';
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#2a2722' : '#fffdf8';
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const stop = (event: PointerEvent) => event.stopPropagation();

function NoteBody({ card, onPatch }: { card: Card; onPatch: CardViewProps['onPatch'] }) {
  const data = card.data;
  return (
    <div className="note-body">
      <textarea
        value={data.text || ''}
        placeholder="Escribe una idea…"
        onChange={(event) => onPatch(card.id, { data: { ...data, text: event.target.value } })}
        onPointerDown={stop}
      />
    </div>
  );
}

function HeadingBody({ card, onPatch }: { card: Card; onPatch: CardViewProps['onPatch'] }) {
  const data = card.data;
  return (
    <div className="heading-wrap">
      <textarea
        className="heading-text"
        value={data.text || ''}
        placeholder="Título"
        onChange={(event) => onPatch(card.id, { data: { ...data, text: event.target.value } })}
        onPointerDown={stop}
      />
    </div>
  );
}

function TodoBody({ card, onPatch }: { card: Card; onPatch: CardViewProps['onPatch'] }) {
  const data = card.data;
  const items: { id: string; text: string; done: boolean }[] = Array.isArray(data.items)
    ? data.items
    : [];
  const [draft, setDraft] = useState('');
  const done = items.filter((item) => item.done).length;

  function commit(next: typeof items) {
    onPatch(card.id, { data: { ...data, items: next } });
  }

  function addItem() {
    const text = draft.trim();
    if (!text) return;
    commit([...items, { id: crypto.randomUUID(), text, done: false }]);
    setDraft('');
  }

  return (
    <div className="todo-body">
      <input
        className="todo-title"
        value={data.title || ''}
        placeholder="Lista"
        onChange={(event) => onPatch(card.id, { data: { ...data, title: event.target.value } })}
        onPointerDown={stop}
      />
      <div className="todo-items">
        {items.map((item, index) => (
          <div className={`todo-item ${item.done ? 'is-done' : ''}`} key={item.id}>
            <button
              type="button"
              className={`todo-check ${item.done ? 'done' : ''}`}
              aria-label={item.done ? 'Marcar pendiente' : 'Marcar hecha'}
              onPointerDown={stop}
              onClick={() => {
                const next = items.slice();
                next[index] = { ...item, done: !item.done };
                commit(next);
              }}
            >
              {item.done ? '✓' : ''}
            </button>
            <input
              value={item.text}
              onChange={(event) => {
                const next = items.slice();
                next[index] = { ...item, text: event.target.value };
                commit(next);
              }}
              onPointerDown={stop}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  const next = items.slice();
                  next.splice(index + 1, 0, {
                    id: crypto.randomUUID(),
                    text: '',
                    done: false,
                  });
                  commit(next);
                }
              }}
            />
            <button
              type="button"
              className="todo-remove"
              title="Quitar"
              onPointerDown={stop}
              onClick={() => commit(items.filter((entry) => entry.id !== item.id))}
            >
              ×
            </button>
          </div>
        ))}
        {items.length === 0 && <div className="todo-empty">Sin tareas todavía.</div>}
      </div>
      <form
        className="todo-add"
        onSubmit={(event) => {
          event.preventDefault();
          addItem();
        }}
      >
        <Plus size={14} />
        <input
          value={draft}
          placeholder="Añadir tarea…"
          onChange={(event) => setDraft(event.target.value)}
          onPointerDown={stop}
        />
      </form>
      <div className="todo-footer">
        <span>
          {done}/{items.length} completadas
        </span>
        <span className="todo-bar">
          <span style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
        </span>
      </div>
    </div>
  );
}

function LinkBody({ card }: { card: Card }) {
  const data = card.data;
  const [imageOk, setImageOk] = useState(true);
  return (
    <div className="link-body">
      <div className="link-main">
        <div className="link-domain">
          <span className="link-favicon">{domainOf(data.url || '').charAt(0).toUpperCase()}</span>
          <span>{domainOf(data.url || '')}</span>
        </div>
        <a
          className="link-title"
          href={data.url}
          target="_blank"
          rel="noreferrer"
          onPointerDown={stop}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void openExternal(data.url);
          }}
          title={data.url}
        >
          {data.title || data.url}
        </a>
        {data.description && <div className="link-desc">{data.description}</div>}
      </div>
      {data.image && imageOk && (
        <img
          className="link-thumb"
          src={data.image}
          alt=""
          onError={() => setImageOk(false)}
          draggable={false}
        />
      )}
      <a
        className="link-open"
        href={data.url}
        target="_blank"
        rel="noreferrer"
        onPointerDown={stop}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void openExternal(data.url);
        }}
        title="Abrir enlace"
      >
        <External size={14} />
      </a>
    </div>
  );
}

function FileBody({ card }: { card: Card }) {
  const data = card.data;
  return (
    <div className="file-body">
      <div className="file-icon">
        <FileIcon size={20} />
      </div>
      <div className="file-info">
        <div className="file-name" title={data.name}>
          {data.name || 'Archivo'}
        </div>
        <div className="file-meta">{formatBytes(Number(data.size) || 0)}</div>
      </div>
      <a
        className="file-dl"
        href={assetUrl(data.assetId, true)}
        download={data.name}
        onPointerDown={stop}
        title="Descargar"
      >
        <Download size={16} />
      </a>
    </div>
  );
}

function BoardBody({
  card,
  boardTitle,
  boardColor,
  childCount,
  onOpenBoard,
}: {
  card: Card;
  boardTitle?: string;
  boardColor?: string;
  childCount: number;
  onOpenBoard: (id: string) => void;
}) {
  const data = card.data;
  const bg = boardColor || data.color || '#f1eee7';
  const fg = contrastText(bg);
  return (
    <div
      className="board-card-body"
      style={{ background: bg, color: fg }}
      onDoubleClick={() => onOpenBoard(data.boardId)}
    >
      <div className="bc-icon">
        <BoardIcon size={18} />
      </div>
      <div className="bc-title">{boardTitle || 'Board'}</div>
      <div className="bc-meta">
        <span>{childCount > 0 ? `${childCount} sub-board${childCount === 1 ? '' : 's'}` : 'Board'}</span>
        <button
          type="button"
          className="bc-open"
          onPointerDown={stop}
          onClick={(event) => {
            event.stopPropagation();
            onOpenBoard(data.boardId);
          }}
        >
          Abrir <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
}

function ColorBody({
  card,
  onToast,
}: {
  card: Card;
  onToast: (message: string) => void;
}) {
  const data = card.data;
  const color = data.color || '#e2643b';
  const fg = contrastText(color);
  return (
    <div className="color-body" style={{ background: color, color: fg }}>
      <div className="color-label">{data.label || 'Color'}</div>
      <button
        type="button"
        className="color-hex"
        onPointerDown={stop}
        onClick={async (event) => {
          event.stopPropagation();
          try {
            await navigator.clipboard.writeText(color);
            onToast(`Copiado ${color}`);
          } catch {
            onToast(color);
          }
        }}
        title="Copiar color"
      >
        <Copy size={12} /> {color.toUpperCase()}
      </button>
    </div>
  );
}

export const CardView = memo(function CardView({
  card,
  selected,
  transient,
  boardTitle,
  boardColor,
  childCount = 0,
  onPointerDown,
  onResizeStart,
  onPatch,
  onDelete,
  onDuplicate,
  onOpenMove,
  onOpenBoard,
  onOpenPalette,
  onLightbox,
  onToast,
}: CardViewProps) {
  const data = card.data || {};
  const pos = transient ?? card;
  const style: CSSProperties = {
    left: pos.x,
    top: pos.y,
    width: pos.w,
    height: pos.h,
    zIndex: card.z,
    background: card.type === 'section' ? data.color || '#f3e9df' : undefined,
  };
  const colorable = ['note', 'todo', 'section', 'color', 'board'].includes(card.type);
  const className = `card card-${card.type} ${selected ? 'selected' : ''}`;

  return (
    <div
      className={className}
      style={style}
      data-card-id={card.id}
      onPointerDown={(event) => onPointerDown(event, card)}
      onDoubleClick={() => {
        if (card.type === 'board') onOpenBoard(data.boardId);
        if (card.type === 'image') onLightbox(data.assetId, data.caption || 'Imagen');
      }}
    >
      <div className="card-toolbar" onPointerDown={stop}>
        {colorable && (
          <button
            type="button"
            className="card-tool"
            title="Cambiar color"
            onClick={(event) => {
              event.stopPropagation();
              onOpenPalette(event, card);
            }}
          >
            <Palette size={14} />
          </button>
        )}
        {card.type === 'image' && (
          <button
            type="button"
            className="card-tool"
            title={data.fit === 'contain' ? 'Rellenar la tarjeta' : 'Ver la imagen completa'}
            onClick={(event) => {
              event.stopPropagation();
              onPatch(card.id, {
                data: { ...data, fit: data.fit === 'contain' ? 'cover' : 'contain' },
              });
            }}
          >
            <Maximize size={14} />
          </button>
        )}
        <button
          type="button"
          className="card-tool"
          title="Mover a otra board"
          onClick={(event) => {
            event.stopPropagation();
            onOpenMove(event, card);
          }}
        >
          <Folder size={14} />
        </button>
        <button
          type="button"
          className="card-tool"
          title="Duplicar"
          onClick={(event) => {
            event.stopPropagation();
            onDuplicate(card.id);
          }}
        >
          <Copy size={14} />
        </button>
        <button
          type="button"
          className="card-tool danger"
          title="Mover a la papelera"
          onClick={(event) => {
            event.stopPropagation();
            onDelete(card.id);
          }}
        >
          <Trash size={14} />
        </button>
      </div>

      {card.type === 'note' && (
        <div
          className="note-surface"
          style={{ background: data.color || CARD_COLORS[0] }}
        >
          <NoteBody card={card} onPatch={onPatch} />
        </div>
      )}
      {card.type === 'heading' && <HeadingBody card={card} onPatch={onPatch} />}
      {card.type === 'todo' && (
        <div className="todo-surface" style={{ background: data.color || '#fffdf8' }}>
          <TodoBody card={card} onPatch={onPatch} />
        </div>
      )}
      {card.type === 'image' && (
        <>
          <div className={`image-wrap ${data.fit === 'contain' ? 'contain' : ''}`} title="Doble clic para ampliar">
            {data.assetId ? (
              <img src={assetUrl(data.assetId)} alt={data.caption || ''} draggable={false} />
            ) : (
              <div className="image-missing">Imagen no disponible</div>
            )}
          </div>
          <div className="image-caption">
            <input
              value={data.caption || ''}
              placeholder="Añadir pie de foto…"
              onChange={(event) => onPatch(card.id, { data: { ...data, caption: event.target.value } })}
              onPointerDown={stop}
            />
          </div>
        </>
      )}
      {card.type === 'link' && <LinkBody card={card} />}
      {card.type === 'file' && <FileBody card={card} />}
      {card.type === 'board' && (
        <BoardBody
          card={card}
          boardTitle={boardTitle}
          boardColor={boardColor}
          childCount={childCount}
          onOpenBoard={onOpenBoard}
        />
      )}
      {card.type === 'color' && <ColorBody card={card} onToast={onToast} />}
      {card.type === 'section' && (
        <>
          <div className="section-head">
            <input
              value={data.title || ''}
              placeholder="Nombre de la sección"
              onChange={(event) => onPatch(card.id, { data: { ...data, title: event.target.value } })}
              onPointerDown={stop}
            />
          </div>
          <div className="section-body" />
        </>
      )}

      <div
        className="resize-handle"
        title="Redimensionar"
        onPointerDown={(event) => {
          event.stopPropagation();
          onResizeStart(event, card);
        }}
      />
    </div>
  );
});
