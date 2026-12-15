import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Card, SearchResults } from '../types';
import { BoardIcon, Close, Search } from './Icons';

const TYPE_LABEL: Record<string, string> = {
  note: 'Nota',
  heading: 'Título',
  todo: 'Tarea',
  image: 'Imagen',
  link: 'Enlace',
  file: 'Archivo',
  color: 'Color',
  board: 'Board',
  section: 'Sección',
};

function cardTitle(card: Card): string {
  const data = card.data || {};
  return (
    data.title ||
    (typeof data.text === 'string' ? data.text.split('\n').find((line: string) => line.trim()) : '') ||
    data.caption ||
    data.name ||
    data.label ||
    data.url ||
    TYPE_LABEL[card.type] ||
    'Tarjeta'
  );
}

function cardSnippet(card: Card): string {
  const data = card.data || {};
  const raw =
    data.text ||
    data.description ||
    data.caption ||
    data.name ||
    data.url ||
    (Array.isArray(data.items) ? data.items.map((item: any) => item.text).join(' · ') : '') ||
    '';
  return String(raw).replace(/\s+/g, ' ').trim().slice(0, 100);
}

export function SearchOverlay({
  onClose,
  onOpenBoard,
  onOpenCard,
}: {
  onClose: () => void;
  onOpenBoard: (id: string) => void;
  onOpenCard: (boardId: string, cardId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const data = await api.search(trimmed);
        if (!cancelled) {
          setResults(data);
          setActive(0);
        }
      } catch {
        if (!cancelled) setResults({ boards: [], cards: [] });
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const items = [
    ...(results?.boards.map((board) => ({
      kind: 'board' as const,
      id: board.id,
      title: board.title,
      subtitle: 'Board',
    })) || []),
    ...(results?.cards.map((card) => ({
      kind: 'card' as const,
      id: card.id,
      boardId: card.boardId,
      title: cardTitle(card),
      subtitle: `${TYPE_LABEL[card.type] || 'Tarjeta'} · ${card.boardTitle}`,
    })) || []),
  ];

  const openItem = (index: number) => {
    const item = items[index];
    if (!item) return;
    if (item.kind === 'board') onOpenBoard(item.id);
    else onOpenCard(item.boardId, item.id);
    onClose();
  };

  return (
    <div
      className="search-overlay"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="search-panel">
        <div className="search-input-row">
          <Search size={19} />
          <input
            ref={inputRef}
            value={query}
            placeholder="Buscar notas, imágenes, enlaces, boards…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onClose();
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((current) => Math.min(items.length - 1, current + 1));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((current) => Math.max(0, current - 1));
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                openItem(active);
              }
            }}
          />
          <button type="button" className="search-close" onClick={onClose}>
            <Close size={16} />
          </button>
        </div>

        <div className="search-results">
          {loading && <div className="search-empty">Buscando…</div>}
          {!loading && query.trim().length < 2 && (
            <div className="search-empty">
              Escribe al menos dos letras. Busca en títulos, notas, tareas y enlaces.
            </div>
          )}
          {!loading && results && items.length === 0 && (
            <div className="search-empty">Nada por aquí. Prueba con otra palabra.</div>
          )}
          {!loading && results && results.boards.length > 0 && (
            <>
              <div className="search-group-label">Boards</div>
              {results.boards.map((board) => {
                const index = items.findIndex((item) => item.kind === 'board' && item.id === board.id);
                return (
                  <button
                    type="button"
                    key={board.id}
                    className={`search-result ${active === index ? 'active' : ''}`}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => openItem(index)}
                  >
                    <span className="sr-icon" style={{ background: board.color }}>
                      <BoardIcon size={14} />
                    </span>
                    <span className="sr-text">
                      <span className="sr-title">{board.title}</span>
                      <span className="sr-meta">Board</span>
                    </span>
                  </button>
                );
              })}
            </>
          )}
          {!loading && results && results.cards.length > 0 && (
            <>
              <div className="search-group-label">Tarjetas</div>
              {results.cards.map((card) => {
                const index = items.findIndex((item) => item.kind === 'card' && item.id === card.id);
                return (
                  <button
                    type="button"
                    key={card.id}
                    className={`search-result ${active === index ? 'active' : ''}`}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => openItem(index)}
                  >
                    <span className="sr-type">{TYPE_LABEL[card.type] || 'Tarjeta'}</span>
                    <span className="sr-text">
                      <span className="sr-title">{cardTitle(card)}</span>
                      <span className="sr-meta">
                        {card.boardTitle}
                        {cardSnippet(card) ? ` · ${cardSnippet(card)}` : ''}
                      </span>
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>

        <div className="search-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> navegar
          </span>
          <span>
            <kbd>↵</kbd> abrir
          </span>
          <span>
            <kbd>Esc</kbd> cerrar
          </span>
        </div>
      </div>
    </div>
  );
}
