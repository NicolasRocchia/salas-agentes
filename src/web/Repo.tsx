import { useState, type FormEvent } from 'react';
import type { RepoMode, Room } from '../shared/types.ts';
import { pickFolder, setRepo, setRepoMode } from './api.ts';
import { useAction } from './useAction.ts';

const isDesktop = navigator.userAgent.includes('Electron');

export function Repo({ room }: { room: Room }) {
  const [path, setPath] = useState('');
  const { busy, problem, run } = useAction();

  const choose = () =>
    run(async () => {
      const picked = await pickFolder();
      if (picked.path) await setRepo(room.id, picked.path);
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await setRepo(room.id, path);
      setPath('');
    });
  };

  return (
    <section className="rules" aria-labelledby="repo-title">
      <h2 id="repo-title">Repo</h2>
      {room.repo ? (
        <>
          <p className="repo-path mono">{room.repo}</p>
          <p className="muted">
            Lo que los agentes leen se envía a Anthropic u OpenAI.
            {room.turn && ' Si cambiás algo de acá ahora, se corta el turno en curso.'}
          </p>
          <label htmlFor="repo-mode">Qué pueden hacer los agentes</label>
          <select
            id="repo-mode"
            value={room.repoMode}
            disabled={busy || room.pendingChanges > 0}
            onChange={(event) => run(() => setRepoMode(room.id, event.target.value as RepoMode))}
          >
            <option value="read">Solo leer</option>
            <option value="edit">Editar en una copia</option>
          </select>
          {room.repoMode === 'edit' && (
            <p className="muted">
              {room.pendingChanges > 0
                ? 'Para cambiar el modo o el repo, primero aplicá o descartá los cambios pendientes.'
                : 'Nada llega a tu carpeta hasta que lo apliques desde la pestaña Cambios.'}
            </p>
          )}
        </>
      ) : (
        <p className="muted">
          Elegí un repo de Git para que los agentes lo lean. Lo que lean se envía a Anthropic u OpenAI.
        </p>
      )}
      {!isDesktop && !room.repo && (
        <form className="repo-form" onSubmit={submit}>
          <label htmlFor="repo-path">Ruta de la carpeta</label>
          <input
            id="repo-path"
            placeholder="D:\Proyectos\mi-repo"
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
          <button type="submit" className="secondary" disabled={busy || !path.trim()}>Asociar</button>
        </form>
      )}
      <div className="row">
        {isDesktop && (
          <button className="small" disabled={busy || room.pendingChanges > 0} onClick={choose}>{room.repo ? 'Cambiar' : 'Elegir carpeta'}</button>
        )}
        {room.repo && (
          <button
            className="small"
            disabled={busy || room.pendingChanges > 0}
            onClick={() => run(() => setRepo(room.id, null))}
          >
            Quitar
          </button>
        )}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
