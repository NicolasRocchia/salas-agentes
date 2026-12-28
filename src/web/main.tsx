import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { documentLanguage, isLanguage, onLanguage, setLanguage } from '../shared/texts/index.ts';
import { App } from './App.tsx';
import { installedLanguage } from './language.ts';
import './styles.css';

function choose(wanted: unknown): void {
  if (isLanguage(wanted)) setLanguage(wanted);
}

onLanguage(() => {
  document.documentElement.lang = documentLanguage();
});
// Para mirar la pantalla en otro idioma que el de la instalación.
const wanted = new URLSearchParams(location.search).get('idioma');
choose(isLanguage(wanted) ? wanted : await installedLanguage());
addEventListener('salas:idioma', (event) => choose((event as CustomEvent).detail));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
