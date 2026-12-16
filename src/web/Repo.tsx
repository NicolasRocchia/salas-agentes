import { useState, type FormEvent } from 'react';
import { ADAPTERS } from '../shared/adapters.ts';
import type { Room } from '../shared/types.ts';
import { pickFolder, setCommands, setEditor, setRepo } from './api.ts';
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
          <label htmlFor="repo-editor">Quién puede editar</label>
          <select
            id="repo-editor"
            value={room.editor ?? ''}
            disabled={busy}
            onChange={(event) => run(() => setEditor(room.id, event.target.value || null))}
          >
            <option value="">Nadie: solo lectura</option>
            {room.participants
              .filter(({ adapter }) => Object.hasOwn(ADAPTERS, adapter))
              .map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          {room.editor && (
            <p className="muted">
              Edita una copia. Nada llega a tu carpeta hasta que lo apliques desde la pestaña Cambios.
            </p>
          )}
          {room.pendingChanges > 0 && (
            <p className="muted">Para cambiar el repo, primero aplicá o descartá los cambios pendientes.</p>
          )}
          {room.editor && <Commands key={room.commands.join('\n')} room={room} />}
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

function Commands({ room }: { room: Room }) {
  const saved = room.commands.join('\n');
  const [text, setText] = useState(saved);
  const { busy, problem, run } = useAction();
  const commands = text.split('\n').map((line) => line.trim()).filter(Boolean);

  return (
    <form
      className="repo-form"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => setCommands(room.id, commands));
      }}
    >
      <label htmlFor="repo-commands">Comandos que puede pedir, uno por línea</label>
      <textarea
        id="repo-commands"
        className="mono commands"
        rows={2}
        placeholder="npm test"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <p className="muted">Cada corrida necesita tu OK.</p>
      {commands.join('\n') !== saved && (
        <button type="submit" className="secondary" disabled={busy}>Guardar comandos</button>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </form>
  );
}
