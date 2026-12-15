import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initApi } from './api';
import './styles.css';

async function boot() {
  try {
    await initApi();
  } catch (error) {
    console.error('No se pudo iniciar el puente con Tauri.', error);
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot();
