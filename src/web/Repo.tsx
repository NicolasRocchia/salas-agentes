import { useRef, useState, type FormEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { Dialog } from './Dialog.tsx';
import { Fold } from './Fold.tsx';
import { pickFolder, setEditor, setReadsRepo, setRepo } from './api.ts';
import { useAction } from './useAction.ts';

const isDesktop = navigator.userAgent.includes('Electron');
const listFormat = new Intl.ListFormat('es-AR', { type: 'conjunction' });
const folderOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function Repo({ room }: { room: Room }) {
  const [path, setPath] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const { busy, problem, run } = useAction();

  const externals = room.participants.filter(({ adapter }) => adapter === 'external');
  const editor = externals.find(({ id }) => id === room.editor);

  const agents = room.participants.filter(({ adapter }) => adapter !== 'human');
  const readers = agents.filter(({ adapter, readsRepo }) => adapter !== 'external' || readsRepo);
  const nextReaders = agents.filter(({ adapter, repoAllowed }) => adapter !== 'external' || repoAllowed).map(({ name }) => name);
  const willRead = useRef(0);
  willRead.current = nextReaders.length + room.absentReaders.length;
  const editorName = room.participants.find(({ id }) => id === room.editor)?.name;

  const use = (repo: string) =>
    run(async () => {
      await setRepo(room.id, repo);
      setPath('');
      setAsked(null);
    });
  const choose = () =>
    run(async () => {
      const picked = await pickFolder();
      if (!picked.path || picked.path === room.repo) return;
      if (willRead.current > 0) setAsked(picked.path);
      else await setRepo(room.id, picked.path);
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (willRead.current > 0) setAsked(path.trim());
    else void use(path.trim());
  };

  const summary = room.repo
    ? `${folderOf(room.repo)} · ${editorName ? `edita ${editorName}` : 'solo lectura'} · ${readers.length === 1 ? 'lee 1' : `leen ${readers.length}`}`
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
            {agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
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
      {problem && !asked && <p className="error" role="alert">{problem}</p>}
      {asked && (
        <Dialog titleId="repo-ask-title" describedBy="repo-ask-readers" onClose={() => setAsked(null)}>
          <div className="dialog-form">
            <h2 id="repo-ask-title">¿Usar <span className="mono">{folderOf(asked)}</span> en esta sala?</h2>
            <p className="repo-path mono">{asked}</p>
            <div id="repo-ask-readers">
              {nextReaders.length > 0 && (
                <p>Van a poder leerlo: {listFormat.format(nextReaders)}. Lo que lean se envía al proveedor de cada uno.</p>
              )}
              {room.absentReaders.length > 0 && <p className="muted">Si vuelven a la sala, {nextReaders.length > 0 ? 'también' : 'van a poder leerlo'}: {listFormat.format(room.absentReaders)}.</p>}
              {editorName && <p className="muted">{editorName} deja de editar.</p>}
            </div>
            {problem && <p className="error" role="alert">{problem}</p>}
            <div className="row">
              <button type="button" className="primary" disabled={busy} onClick={() => use(asked)}>Usar este repo</button>
              <button type="button" className="secondary" data-initial-focus onClick={() => setAsked(null)}>Cancelar</button>
            </div>
          </div>
        </Dialog>
      )}
    </Fold>
  );
}
