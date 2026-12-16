import { useState, type FormEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { pickFolder, setRepo } from './api.ts';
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
            Los agentes lo leen y no pueden modificarlo. Lo que leen se envía a Anthropic u OpenAI.
            {room.turn && ' Si lo cambiás o lo quitás ahora, se corta el turno en curso.'}
          </p>
        </>
      ) : (
        <p className="muted">
          Elegí un repo de Git para que los agentes lo lean, sin modificarlo. Lo que lean se envía a Anthropic u OpenAI.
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
          <button className="small" disabled={busy} onClick={choose}>{room.repo ? 'Cambiar' : 'Elegir carpeta'}</button>
        )}
        {room.repo && (
          <button className="small" disabled={busy} onClick={() => run(() => setRepo(room.id, null))}>Quitar</button>
        )}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}
