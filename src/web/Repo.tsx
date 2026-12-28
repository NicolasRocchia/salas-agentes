import { useRef, useState, type FormEvent } from 'react';
import type { Room } from '../shared/types.ts';
import { Dialog } from './Dialog.tsx';
import { pickFolder, setEditor, setReadsRepo, setRepo } from './api.ts';
import { Rich } from './Rich.tsx';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

const isDesktop = navigator.userAgent.includes('Electron');
const folderOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function Repo({ room }: { room: Room }) {
  const { repo: t, actions, frame } = useTexts();
  const [path, setPath] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const { busy, problem, run } = useAction();

  const externals = room.participants.filter(({ adapter, guest }) => adapter === 'external' && !guest);
  const editor = externals.find(({ id }) => id === room.editor);

  const agents = room.participants.filter(({ adapter, guest }) => adapter !== 'human' && !guest);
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

  return (
    <section className="dialog-block" aria-labelledby="repo-title">
      <h3 id="repo-title">{t.title}</h3>
      {room.repo ? (
        <>
          <p className="repo-path mono">{room.repo}</p>
          <p className="muted">{room.turn ? t.sentCutsTurn : t.sent}</p>
          <label htmlFor="repo-editor">{t.editor}</label>
          <select
            id="repo-editor"
            value={room.editor ?? ''}
            disabled={busy}
            onChange={(event) => run(() => setEditor(room.id, event.target.value || null))}
          >
            <option value="">{t.noEditor}</option>
            {agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          {room.editor && <p className="muted">{t.editsCopy({ tab: frame.tabs.changes })}</p>}
          {editor && <p className="muted">{t.ownPermissions({ name: editor.name })}</p>}
          {externals.length > 0 && (
            <fieldset className="repo-readers" disabled={busy}>
              <legend>{t.readers}</legend>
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
          {room.pendingChanges > 0 && <p className="muted">{t.pendingFirst}</p>}
        </>
      ) : (
        <p className="muted">{t.choose}</p>
      )}
      {!isDesktop && !room.repo && (
        <form className="repo-form" onSubmit={submit}>
          <label htmlFor="repo-path">{t.path}</label>
          <input id="repo-path" placeholder={t.pathExample} value={path} onChange={(event) => setPath(event.target.value)} />
          <button type="submit" className="secondary" disabled={busy || !path.trim()}>{t.associate}</button>
        </form>
      )}
      <div className="row">
        {isDesktop && (
          <button className="small" disabled={busy || room.pendingChanges > 0} onClick={choose}>{room.repo ? t.change : t.pick}</button>
        )}
        {room.repo && (
          <button className="small" disabled={busy || room.pendingChanges > 0} onClick={() => run(() => setRepo(room.id, null))}>
            {t.remove}
          </button>
        )}
      </div>
      {problem && !asked && <p className="error" role="alert">{problem}</p>}
      {asked && (
        <Dialog titleId="repo-ask-title" describedBy="repo-ask-readers" onClose={() => setAsked(null)}>
          <div className="dialog-form">
            <h2 id="repo-ask-title"><Rich parts={t.ask.title.parts({ folder: <span className="mono">{folderOf(asked)}</span> })} /></h2>
            <p className="repo-path mono">{asked}</p>
            <div id="repo-ask-readers">
              {nextReaders.length > 0 && <p>{t.ask.readers({ count: nextReaders.length, names: nextReaders })}</p>}
              {room.absentReaders.length > 0 && (
                <p className="muted">{(nextReaders.length > 0 ? t.ask.absentToo : t.ask.absent)({ count: room.absentReaders.length, names: room.absentReaders })}</p>
              )}
              {editorName && <p className="muted">{t.ask.stopsEditing({ name: editorName })}</p>}
            </div>
            {problem && <p className="error" role="alert">{problem}</p>}
            <div className="row">
              <button type="button" className="primary" disabled={busy} onClick={() => use(asked)}>{t.ask.use}</button>
              <button type="button" className="secondary" data-initial-focus onClick={() => setAsked(null)}>{actions.cancel}</button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
