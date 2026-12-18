import { useEffect, useState } from 'react';
import { DOWNLOAD_URL } from '../shared/network.ts';
import { fetchUpdate } from './api.ts';

export function UpdateNotice() {
  const [latest, setLatest] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchUpdate().then((update) => mounted && setLatest(update.latest)).catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="update-slot" role="status">
      {latest && (
        <div className="update-notice">
          <p>
            Hay una versión nueva: {latest}.{' '}
            <a href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">Descargar</a>
          </p>
          <p className="muted">
            Se abre en tu navegador. Para instalarla vas a tener que cerrar Salas. Tus salas se conservan.
          </p>
        </div>
      )}
    </div>
  );
}
