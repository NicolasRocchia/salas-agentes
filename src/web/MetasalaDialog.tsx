import { useEffect, useState } from 'react';
import { MESA_CODE_PREFIX } from '../shared/network.ts';
import type { MetasalaStatus, Room } from '../shared/types.ts';
import { createMetasala, inviteToMetasala, joinMetasala, leaveMetasala, removeFromMetasala } from './api.ts';
import { CopyButton } from './CopyButton.tsx';
import { Dialog } from './Dialog.tsx';
import { isLinked } from './metasala.ts';
import { describeProblem } from './problems.ts';
import { Rich } from './Rich.tsx';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

interface MetasalaDialogProps {
  room: Room;
  status: MetasalaStatus | null;
  onClose: () => void;
  onEntered: () => void;
  onLeft: () => void;
  onStatus: (status: MetasalaStatus) => void;
}

// Los espacios de los bordes quedan fuera del span: adentro tomarían la letra más chica de .muted y cambiaría la separación con el nombre.
function muted(said: string) {
  const words = said.trim();
  const start = said.indexOf(words);
  return (
    <>
      {said.slice(0, start)}
      {words && <span className="muted">{words}</span>}
      {said.slice(start + words.length)}
    </>
  );
}

export function MetasalaDialog({ room, status, onClose, onEntered, onLeft, onStatus }: MetasalaDialogProps) {
  const { metasalaDialog: t, actions, errors } = useTexts();
  const { busy: acting, problem, run } = useAction();
  // La respuesta puede llegar antes que la sala ya vinculada, y hasta entonces no hay una mesa a la que pasar.
  const [entered, setEntered] = useState(false);
  const linked = isLinked(room);
  useEffect(() => {
    if (entered && linked) onEntered();
  }, [entered, linked]);
  const busy = acting || entered;
  const [code, setCode] = useState('');
  const [guest, setGuest] = useState('');
  const [invitation, setInvitation] = useState<{ code: string; name: string } | null>(null);

  const enter = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      setEntered(true);
    });

  return (
    <Dialog titleId="mesa-title" medium onClose={onClose}>
      <div className="dialog-head">
        <h2 id="mesa-title">{status ? t.title : t.connectTitle}</h2>
        <button className="small" onClick={onClose}>{actions.close}</button>
      </div>
      {!status && (
        <section className="dialog-block" aria-labelledby="mesa-create-title">
          <h3 id="mesa-create-title">{t.create}</h3>
          <p className="muted">{t.createHelp}</p>
          <p className="muted">{t.createWarning}</p>
          <button className="primary" disabled={busy} onClick={() => enter(() => createMetasala(room.id))}>{t.create}</button>
        </section>
      )}
      {status && (
        <p role="status">
          {status.role === 'host' ? t.host : t.member}{' '}
          {status.problem?.message && <span className="error">{describeProblem(errors, status.problem)}</span>}
        </p>
      )}
      {status?.role !== 'host' && (
        <section className="dialog-block" aria-labelledby="mesa-join-title">
          <h3 id="mesa-join-title">{status ? t.reconnect : t.join}</h3>
          <label htmlFor="mesa-code">{status ? t.freshCode : t.code}</label>
          <textarea id="mesa-code" rows={2} value={code} disabled={busy} placeholder={`${MESA_CODE_PREFIX}…`} onChange={(event) => setCode(event.target.value)} />
          <button className="secondary" disabled={busy || !code.trim()} onClick={() => enter(() => joinMetasala(room.id, code))}>
            {status ? t.reconnect : t.joinAction}
          </button>
        </section>
      )}
      {status?.outlet && (
        <section className="dialog-block" aria-labelledby="mesa-invite-title">
          <h3 id="mesa-invite-title">{t.invite}</h3>
          <p className={status.outlet.ready ? 'muted' : 'error'} role="status">
            {status.outlet.ready ? t.outletReady : status.outlet.problem ? describeProblem(errors, status.outlet.problem) : t.outletOpening}
          </p>
          <label htmlFor="mesa-guest">{t.guest}</label>
          <input id="mesa-guest" data-initial-focus value={guest} disabled={busy} maxLength={80} placeholder={t.guestExample} onChange={(event) => setGuest(event.target.value)} />
          <button
            className="secondary"
            disabled={busy || !guest.trim() || !status.outlet.ready}
            onClick={() => run(async () => setInvitation(await inviteToMetasala(room.id, { name: guest })))}
          >
            {t.createInvitation}
          </button>
          {invitation && (
            <>
              <p><Rich parts={t.invitationHelp.parts({ name: <strong>{invitation.name}</strong> })} /></p>
              <textarea className="mono" rows={3} readOnly value={invitation.code} aria-label={t.invitationCode} onFocus={(event) => event.target.select()} />
              <CopyButton text={invitation.code} label={t.copyCode} />
            </>
          )}
        </section>
      )}
      {status?.outlet && status.voices.length > 0 && (
        <section className="dialog-block" aria-labelledby="mesa-voices-title">
          <h3 id="mesa-voices-title">{t.voices}</h3>
          <ul className="voices">
            {status.voices.map(({ id, name, joined }) => (
              <li key={id}>
                <span>
                  <Rich parts={(joined ? t.joined : t.notJoined).parts({ name: <strong><bdi>{name}</bdi></strong> })} text={muted} />
                </span>
                <span className="voice-actions">
                  <button
                    className="small"
                    disabled={busy || !status.outlet?.ready}
                    aria-label={t.newCodeLabel({ name })}
                    onClick={() => run(async () => setInvitation(await inviteToMetasala(room.id, { voiceId: id })))}
                  >
                    {t.newCode}
                  </button>
                  <button
                    className="small danger"
                    disabled={busy}
                    aria-label={t.removeLabel({ name })}
                    onClick={() =>
                      run(async () => {
                        onStatus((await removeFromMetasala(room.id, id)).status);
                        setInvitation((shown) => (shown?.name === name ? null : shown));
                      })
                    }
                  >
                    {t.remove}
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <p className="muted">{t.voicesHelp}</p>
        </section>
      )}
      {status && (
        <section className="dialog-block" aria-labelledby="mesa-leave-title">
          <h3 id="mesa-leave-title">{t.leave}</h3>
          <p className="muted">{status.role === 'host' ? t.leaveHost : t.leaveMember}</p>
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await leaveMetasala(room.id);
                onLeft();
              })
            }
          >
            {t.leaveAction}
          </button>
        </section>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </Dialog>
  );
}
