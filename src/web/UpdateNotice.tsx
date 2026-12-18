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
        <p className="update-notice">
          Hay una versión nueva: {latest}.{' '}
          <a href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">Descargar</a>
        </p>
      )}
    </div>
  );
}
