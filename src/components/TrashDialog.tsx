import { useEffect, useState } from 'react';
import { api, relativeTime } from '../api';
import type { TrashData } from '../types';
import { BoardIcon, Rotate, Trash } from './Icons';
import { Modal } from './Modal';

function cardLabel(card: TrashData['cards'][number]): string {
  const data = card.data || {};
  return (
    data.title ||
    (typeof data.text === 'string' ? data.text.split('\n').find((line: string) => line.trim()) : '') ||
    data.caption ||
    data.name ||
    data.label ||
    data.url ||
    'Tarjeta'
  );
}

export function TrashDialog({
  onClose,
  onChanged,
  onToast,
}: {
  onClose: () => void;
  onChanged: () => void;
  onToast: (message: string) => void;
}) {
  const [data, setData] = useState<TrashData | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setData(await api.trash());
    } catch {
      onToast('No se pudo abrir la papelera.');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restore = async (kind: 'board' | 'card', id: string) => {
    setBusy(true);
    try {
      await api.restore(kind, id);
      await load();
      onChanged();
      onToast('Restaurado correctamente.');
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'No se pudo restaurar.');
    } finally {
      setBusy(false);
    }
  };

  const purge = async (kind: 'board' | 'card', id: string) => {
    if (!window.confirm('Esto eliminará el contenido para siempre. ¿Continuar?')) return;
    setBusy(true);
    try {
      await api.purge(kind, id);
      await load();
      onChanged();
      onToast('Eliminado definitivamente.');
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Papelera"
      subtitle="Lo que borras se guarda aquí. Puedes restaurarlo o eliminarlo para siempre."
      onClose={onClose}
      wide
    >
      {!data && <div className="trash-empty">Cargando…</div>}

      {data && data.boards.length === 0 && data.cards.length === 0 && (
        <div className="trash-empty">La papelera está vacía.</div>
      )}

      {data && data.boards.length > 0 && (
        <div className="trash-section">
          <div className="trash-title">Boards</div>
          {data.boards.map((board) => (
            <div className="trash-row" key={board.id}>
              <span className="trash-icon" style={{ background: board.color }}>
                <BoardIcon size={15} />
              </span>
              <span className="trash-text">
                <strong>{board.title}</strong>
                <small>
                  {board.cardCount} tarjeta{board.cardCount === 1 ? '' : 's'} · borrada{' '}
                  {relativeTime(board.deletedAt || board.updatedAt)}
                </small>
              </span>
              <span className="trash-actions">
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => restore('board', board.id)}
                >
                  <Rotate size={13} /> Restaurar
                </button>
                <button
                  type="button"
                  className="btn icon small danger"
                  disabled={busy}
                  title="Eliminar para siempre"
                  onClick={() => purge('board', board.id)}
                >
                  <Trash size={14} />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {data && data.cards.length > 0 && (
        <div className="trash-section">
          <div className="trash-title">Tarjetas</div>
          {data.cards.map((card) => (
            <div className="trash-row" key={card.id}>
              <span className="trash-icon neutral">{card.type.slice(0, 1).toUpperCase()}</span>
              <span className="trash-text">
                <strong>{cardLabel(card)}</strong>
                <small>
                  {card.boardTitle} · borrada {relativeTime(card.deletedAt || card.updatedAt)}
                </small>
              </span>
              <span className="trash-actions">
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => restore('card', card.id)}
                >
                  <Rotate size={13} /> Restaurar
                </button>
                <button
                  type="button"
                  className="btn icon small danger"
                  disabled={busy}
                  title="Eliminar para siempre"
                  onClick={() => purge('card', card.id)}
                >
                  <Trash size={14} />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cerrar
        </button>
      </div>
    </Modal>
  );
}
