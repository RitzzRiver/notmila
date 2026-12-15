import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import type { LinkPreview } from '../types';
import { Modal } from './Modal';

export function LinkDialog({
  initialUrl = '',
  onClose,
  onAdd,
}: {
  initialUrl?: string;
  onClose: () => void;
  onAdd: (preview: LinkPreview) => void;
}) {
  const [url, setUrl] = useState(initialUrl);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const valid = /^https?:\/\/\S+$/i.test(url.trim());

  useEffect(() => {
    const trimmed = url.trim();
    if (!valid) {
      setPreview(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const result = await api.linkPreview(trimmed);
        if (!cancelled) setPreview(result);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo leer el enlace.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) {
      setError('Escribe un enlace que empiece por http:// o https://');
      return;
    }
    const fallback = new URL(url.trim());
    onAdd(
      preview || {
        url: fallback.toString(),
        title: fallback.hostname.replace(/^www\./, ''),
        siteName: fallback.hostname.replace(/^www\./, ''),
      },
    );
  };

  return (
    <Modal
      title="Añadir un enlace"
      subtitle="Pega una URL y notmila intentará traer el título, la descripción y una imagen de vista previa."
      onClose={onClose}
    >
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="link-url">Enlace</label>
          <input
            id="link-url"
            type="url"
            autoFocus
            placeholder="https://…"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </div>

        {loading && <div className="preview-loading">Buscando vista previa…</div>}

        {preview && !loading && (
          <div className="link-preview-box">
            {preview.image && (
              <img
                src={preview.image}
                alt=""
                onError={(event) => {
                  (event.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            )}
            <div>
              <div className="lpb-domain">{preview.siteName || new URL(preview.url).hostname}</div>
              <div className="lpb-title">{preview.title}</div>
              {preview.description && <div className="lpb-desc">{preview.description}</div>}
            </div>
          </div>
        )}

        {error && <div className="form-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn solid" disabled={!valid || loading}>
            Añadir al lienzo
          </button>
        </div>
      </form>
    </Modal>
  );
}
