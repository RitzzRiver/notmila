import { useEffect, useState, type ReactNode } from 'react';
import type { Board } from '../types';
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash,
} from './Icons';

interface SidebarProps {
  boards: Board[];
  activeId: string | null;
  path: Board[];
  open: boolean;
  onCloseMobile: () => void;
  onOpen: (id: string) => void;
  onCreateBoard: (parentId: string | null) => void;
  onDeleteBoard: (id: string) => void;
  onRenameBoard: (id: string, title: string) => void;
  onSearch: () => void;
  onImport: () => void;
  onTrash: () => void;
}

export function Sidebar({
  boards,
  activeId,
  path,
  open,
  onCloseMobile,
  onOpen,
  onCreateBoard,
  onDeleteBoard,
  onRenameBoard,
  onSearch,
  onImport,
  onTrash,
}: SidebarProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      return new Set<string>(JSON.parse(localStorage.getItem('notmila.expanded') || '[]'));
    } catch {
      return new Set<string>();
    }
  });
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    localStorage.setItem('notmila.expanded', JSON.stringify(Array.from(expanded)));
  }, [expanded]);

  useEffect(() => {
    if (!path.length) return;
    setExpanded((current) => {
      const next = new Set(current);
      let changed = false;
      for (const board of path) {
        if (!boards.some((child) => child.parentId === board.id)) continue;
        if (!next.has(board.id)) {
          next.add(board.id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const toggle = (id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const childrenOf = (id: string) =>
    boards.filter((board) => board.parentId === id).sort((a, b) => a.createdAt - b.createdAt);

  const roots = boards.filter((board) => board.parentId === null).sort((a, b) => a.createdAt - b.createdAt);

  const commitRename = () => {
    if (!editing) return;
    const title = editing.title.trim();
    if (title) onRenameBoard(editing.id, title);
    setEditing(null);
  };

  const renderBoard = (board: Board, depth: number): ReactNode => {
    const children = childrenOf(board.id);
    const isOpen = expanded.has(board.id);
    const isEditing = editing?.id === board.id;
    return (
      <div key={board.id}>
        <div
          className={`board-row ${activeId === board.id ? 'active' : ''}`}
          style={{ paddingLeft: 4 + depth * 13 }}
          onClick={() => {
            onOpen(board.id);
            onCloseMobile();
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            setEditing({ id: board.id, title: board.title });
          }}
        >
          <button
            type="button"
            className={`chevron ${children.length ? '' : 'empty'}`}
            onClick={(event) => {
              event.stopPropagation();
              if (children.length) toggle(board.id);
            }}
            tabIndex={-1}
          >
            {children.length > 0 ? (
              isOpen ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )
            ) : null}
          </button>
          <span className="dot" style={{ background: board.color }} />
          {isEditing ? (
            <input
              className="rename-input"
              autoFocus
              value={editing?.title ?? ''}
              onClick={(event) => event.stopPropagation()}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                if (!editing) return;
                setEditing({ ...editing, title: event.target.value });
              }}
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitRename();
                if (event.key === 'Escape') setEditing(null);
              }}
            />
          ) : (
            <span className="name" title={board.title}>
              {board.title}
            </span>
          )}
          {!isEditing && (
            <span className="row-actions" onClick={(event) => event.stopPropagation()}>
              <button
                type="button"
                title="Nueva sub-board"
                onClick={() => onCreateBoard(board.id)}
              >
                <Plus size={13} />
              </button>
              <button
                type="button"
                title="Renombrar"
                onClick={() => setEditing({ id: board.id, title: board.title })}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                title="Mover a la papelera"
                onClick={() => onDeleteBoard(board.id)}
              >
                <Trash size={13} />
              </button>
            </span>
          )}
        </div>
        {isOpen && children.map((child) => renderBoard(child, depth + 1))}
      </div>
    );
  };

  return (
    <>
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-head">
          <div className="brand">
            <span className="brand-mark">n</span>
            <span className="brand-name">notmila</span>
          </div>
          <button
            type="button"
            className="btn icon ghost"
            title="Nueva board"
            onClick={() => onCreateBoard(null)}
          >
            <Plus size={17} />
          </button>
        </div>

        <div className="sidebar-search">
          <button type="button" onClick={onSearch}>
            <Search size={15} />
            <span>Buscar en todo</span>
            <kbd>⌘K</kbd>
          </button>
        </div>

        <div className="sidebar-section-label">
          <span>Boards</span>
          <button type="button" title="Nueva board" onClick={() => onCreateBoard(null)}>
            <Plus size={13} />
          </button>
        </div>

        <nav className="board-tree">
          {roots.length === 0 && <div className="tree-empty">Todavía no hay boards.</div>}
          {roots.map((board) => renderBoard(board, 0))}
        </nav>

        <div className="sidebar-footer">
          <button type="button" className="side-btn" onClick={onImport}>
            <FolderPlus size={16} />
            Importar carpeta
          </button>
          <button type="button" className="side-btn" onClick={onTrash}>
            <Trash size={16} />
            Papelera
          </button>
          <div className="sidebar-note">Local · tus archivos viven en data/</div>
        </div>
      </aside>
      {open && <div className="sidebar-backdrop" onClick={onCloseMobile} />}
    </>
  );
}
