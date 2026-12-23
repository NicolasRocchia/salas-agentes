import { useEffect, useState } from 'react';
import { DOWNLOAD_URL } from '../shared/network.ts';
import { fetchUpdate } from './api.ts';
import { Rich } from './Rich.tsx';
import { useTexts } from './useTexts.ts';

export function UpdateNotice() {
  const t = useTexts().update;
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
            <Rich parts={t.available.parts({ version: latest, download: <a href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">{t.download}</a> })} />
          </p>
          <p className="muted">{t.help}</p>
        </div>
      )}
    </div>
  );
}
