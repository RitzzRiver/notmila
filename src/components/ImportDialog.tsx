import { useState } from 'react';
import { api, isDesktop } from '../api';
import type { ImportResult, ScanResult } from '../types';
import { Folder, FolderPlus, Image, Sparkle } from './Icons';
import { Modal } from './Modal';

export function ImportDialog({
  boardId,
  boardTitle,
  onClose,
  onImported,
}: {
  boardId: string;
  boardTitle: string;
  onClose: () => void;
  onImported: (result: ImportResult) => void;
}) {
  const [folder, setFolder] = useState(
    () => localStorage.getItem('notmila.importPath') || '',
  );
  const [depth, setDepth] = useState(2);
  const [createBoards, setCreateBoards] = useState(true);
  const [imagesOnly, setImagesOnly] = useState(false);
  const [maxFiles, setMaxFiles] = useState(300);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  const scanFolder = async () => {
    if (!folder.trim()) {
      setError('Escribe la ruta de una carpeta.');
      return;
    }
    setScanning(true);
    setError('');
    try {
      const result = await api.scanFolder(folder.trim(), depth);
      setScan(result);
      if (!result.exists && result.error) setError(result.error);
      localStorage.setItem('notmila.importPath', folder.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer la carpeta.');
      setScan(null);
    } finally {
      setScanning(false);
    }
  };

  const pickFolder = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Elegir carpeta para importar',
      });
      if (typeof selected === 'string') {
        setFolder(selected);
        setScan(null);
        setError('');
      }
    } catch {
      /* el usuario canceló */
    }
  };

  const runImport = async () => {
    if (!scan?.exists) {
      setError('Analiza primero una carpeta válida.');
      return;
    }
    setImporting(true);
    setError('');
    try {
      localStorage.setItem('notmila.importPath', folder.trim());
      const result = await api.importFolder({
        path: folder.trim(),
        boardId,
        createBoards,
        depth,
        imagesOnly,
        maxFiles,
      });
      onImported(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'La importación ha fallado.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      title="Importar una carpeta"
      subtitle={`Convierte las subcarpetas en boards y sus archivos en tarjetas. Destino: “${boardTitle}”.`}
      onClose={onClose}
      wide
    >
      <div className="field">
        <label htmlFor="import-path">Ruta de la carpeta en este ordenador</label>
        <div className="input-with-button">
          <input
            id="import-path"
            type="text"
            placeholder="/home/tu-usuario/Imágenes/moodboard"
            value={folder}
            onChange={(event) => {
              setFolder(event.target.value);
              setScan(null);
              setError('');
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                scanFolder();
              }
            }}
          />
          <button type="button" className="btn" onClick={scanFolder} disabled={scanning}>
            {scanning ? 'Analizando…' : 'Analizar'}
          </button>
          {isDesktop() && (
            <button type="button" className="btn" onClick={pickFolder} title="Elegir carpeta">
              Elegir…
            </button>
          )}
        </div>
        <div className="field-hint">
          Se lee desde el servidor local, así que la carpeta debe existir en este equipo. Se copiarán
          los archivos a <code>data/uploads</code>.
        </div>
      </div>

      {scan?.exists && (
        <div className="import-preview">
          <div className="import-stats">
            <div>
              <strong>{scan.folders.length}</strong>
              <span>subcarpetas</span>
            </div>
            <div>
              <strong>{scan.totalImages + scan.rootImages}</strong>
              <span>imágenes</span>
            </div>
            <div>
              <strong>{scan.totalFiles + scan.rootFiles}</strong>
              <span>archivos</span>
            </div>
          </div>

          {scan.folders.length > 0 ? (
            <div className="folder-list">
              {scan.folders.map((entry) => (
                <div className="folder-row" key={entry.path}>
                  <span className="folder-name">
                    <Folder size={14} /> {entry.name}
                  </span>
                  <span className="folder-count">
                    {entry.images > 0 && (
                      <span className="count-pill">
                        <Image size={11} /> {entry.images}
                      </span>
                    )}
                    <span>{entry.files} archivos</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="import-empty">
              No hay subcarpetas dentro. Los archivos de esta carpeta se añadirán directamente a la
              board actual.
            </div>
          )}

          <div className="import-options">
            <label className="check-row">
              <input
                type="checkbox"
                checked={createBoards}
                onChange={(event) => setCreateBoards(event.target.checked)}
              />
              <span>
                <strong>Una board por subcarpeta</strong>
                <small>Cada carpeta se convierte en una board hija con sus archivos dentro.</small>
              </span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={imagesOnly}
                onChange={(event) => setImagesOnly(event.target.checked)}
              />
              <span>
                <strong>Solo imágenes</strong>
                <small>Ignora documentos, vídeos y otros archivos.</small>
              </span>
            </label>
            <div className="import-row">
              <label>
                Profundidad
                <select
                  value={depth}
                  onChange={(event) => {
                    setDepth(Number(event.target.value));
                    setScan(null);
                  }}
                >
                  <option value={1}>Solo el primer nivel</option>
                  <option value={2}>2 niveles</option>
                  <option value={3}>3 niveles</option>
                  <option value={4}>4 niveles</option>
                </select>
              </label>
              <label>
                Máximo de archivos
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={maxFiles}
                  onChange={(event) => setMaxFiles(Number(event.target.value))}
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {error && <div className="form-error">{error}</div>}

      {!scan?.exists && (
        <div className="import-tip">
          <Sparkle size={16} />
          <span>
            Consejo: una carpeta por moodboard o proyecto. Notmila creará una board por cada
            subcarpeta y colocará las imágenes en una cuadrícula ordenada.
          </span>
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn solid"
          disabled={!scan?.exists || importing || scanning}
          onClick={runImport}
        >
          <FolderPlus size={15} />
          {importing
            ? 'Importando…'
            : scan?.exists
              ? `Importar ${scan.totalFiles + scan.rootFiles} archivos`
              : 'Importar'}
        </button>
      </div>
    </Modal>
  );
}
