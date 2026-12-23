import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { documentLanguage, isLanguage, onLanguage, setLanguage } from '../shared/texts/index.ts';
import { App } from './App.tsx';
import './styles.css';

// Todavía no hay dónde elegir el idioma: se prueba con ?idioma= en la dirección o, con la pantalla abierta, con el evento salas:idioma.
function choose(wanted: unknown): void {
  if (isLanguage(wanted)) setLanguage(wanted);
}

onLanguage(() => {
  document.documentElement.lang = documentLanguage();
});
choose(new URLSearchParams(location.search).get('idioma'));
addEventListener('salas:idioma', (event) => choose((event as CustomEvent).detail));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
