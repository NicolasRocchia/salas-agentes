import { useState, type FormEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { Fold } from './Fold.tsx';
import { pickFolder, setEditor, setReadsRepo, setRepo } from './api.ts';
import { useAction } from './useAction.ts';

const isDesktop = navigator.userAgent.includes('Electron');

export function Repo({ room }: { room: Room }) {
  const [path, setPath] = useState('');
  const { busy, problem, run } = useAction();

  const externals = room.participants.filter(({ adapter }) => adapter === 'external');
  const editor = externals.find(({ id }) => id === room.editor);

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

  const editorName = room.participants.find(({ id }) => id === room.editor)?.name;
  const summary = room.repo
    ? `${room.repo.split(/[\\/]/).filter(Boolean).pop()} · ${editorName ? `edita ${editorName}` : 'solo lectura'}`
    : 'Sin repo';

  return (
    <Fold id="repo-fold" title="Repo" summary={summary}>
      {room.repo ? (
        <>
          <p className="repo-path mono">{room.repo}</p>
          <p className="muted">
            Lo que los agentes leen se envía al proveedor de cada uno.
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
              .filter(({ adapter }) => adapter !== 'human')
              .map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          {room.editor && (
            <p className="muted">
              Edita una copia. Nada llega a tu carpeta hasta que lo apliques desde la pestaña Cambios. Para correr los
              tests u otro comando, te pide permiso cada vez.
            </p>
          )}
          {editor && (
            <p className="muted">
              {editor.name} usa los permisos de su propio programa. Si ahí puede escribir en tu carpeta, la app no lo
              puede frenar.
            </p>
          )}
          {externals.length > 0 && (
            <fieldset className="repo-readers" disabled={busy}>
              <legend>Conectados por su cuenta que pueden leerlo</legend>
              {externals.map(({ id, name, readsRepo = false }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={readsRepo}
                    disabled={id === room.editor}
                    onChange={() => run(() => setReadsRepo(room.id, id, !readsRepo))}
                  />
                  {name}
                </label>
              ))}
            </fieldset>
          )}
          {room.pendingChanges > 0 && (
            <p className="muted">Para cambiar el repo, primero aplicá o descartá los cambios pendientes.</p>
          )}
        </>
      ) : (
        <p className="muted">
          Elegí un repo de Git para que los agentes lo lean. Lo que lean se envía al proveedor de cada uno.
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
    </Fold>
  );
}
