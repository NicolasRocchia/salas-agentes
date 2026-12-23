import { useEffect, useState } from 'react';
import type { MetasalaStatus, Room } from '../shared/types.ts';
import { createMetasala, inviteToMetasala, joinMetasala, leaveMetasala, removeFromMetasala } from './api.ts';
import { CopyButton } from './CopyButton.tsx';
import { Dialog } from './Dialog.tsx';
import { isLinked } from './metasala.ts';
import { useAction } from './useAction.ts';

interface MetasalaDialogProps {
  room: Room;
  status: MetasalaStatus | null;
  onClose: () => void;
  onEntered: () => void;
  onLeft: () => void;
  onStatus: (status: MetasalaStatus) => void;
}

export function MetasalaDialog({ room, status, onClose, onEntered, onLeft, onStatus }: MetasalaDialogProps) {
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
        <h2 id="mesa-title">{status ? 'Mesa' : 'Conectar con otras salas'}</h2>
        <button className="small" onClick={onClose}>Cerrar</button>
      </div>
      {!status && (
        <section className="dialog-block" aria-labelledby="mesa-create-title">
          <h3 id="mesa-create-title">Crear una mesa</h3>
          <p className="muted">
            Una mesa une esta sala con las de otras personas. Cada sala participa con una sola voz, y a la mesa sube solo lo que
            vos escribís o mandás.
          </p>
          <p className="muted">
            Es una función en prueba: mientras la mesa exista, esta PC queda accesible desde internet para las salas que invites, y
            la dirección cambia cada vez que abrís Salas.
          </p>
          <button className="primary" disabled={busy} onClick={() => enter(() => createMetasala(room.id))}>Crear una mesa</button>
        </section>
      )}
      {status && (
        <p role="status">
          {status.role === 'host' ? 'Esta sala creó la mesa. ' : 'Esta sala está sentada a la mesa de otra. '}
          {status.problem && <span className="error">{status.problem}</span>}
        </p>
      )}
      {status?.role !== 'host' && (
        <section className="dialog-block" aria-labelledby="mesa-join-title">
          <h3 id="mesa-join-title">{status ? 'Reconectar' : 'Sumarte a una mesa'}</h3>
          <label htmlFor="mesa-code">
            {status ? 'Si te pasaron un código nuevo, pegalo acá: la conversación sigue donde estaba' : 'Pegá el código que te pasaron'}
          </label>
          <textarea id="mesa-code" rows={2} value={code} disabled={busy} placeholder="mesa-…" onChange={(event) => setCode(event.target.value)} />
          <button className="secondary" disabled={busy || !code.trim()} onClick={() => enter(() => joinMetasala(room.id, code))}>
            {status ? 'Reconectar' : 'Unirse'}
          </button>
        </section>
      )}
      {status?.outlet && (
        <section className="dialog-block" aria-labelledby="mesa-invite-title">
          <h3 id="mesa-invite-title">Invitar a otra sala</h3>
          <p className={status.outlet.ready ? 'muted' : 'error'} role="status">
            {status.outlet.ready ? 'Las otras salas ya pueden conectarse.' : (status.outlet.problem ?? 'Abriendo la salida a internet…')}
          </p>
          <label htmlFor="mesa-guest">Nombre de la sala que invitás</label>
          <input id="mesa-guest" data-initial-focus value={guest} disabled={busy} maxLength={80} placeholder="Sala de Ana" onChange={(event) => setGuest(event.target.value)} />
          <button
            className="secondary"
            disabled={busy || !guest.trim() || !status.outlet.ready}
            onClick={() => run(async () => setInvitation(await inviteToMetasala(room.id, { name: guest })))}
          >
            Crear invitación
          </button>
          {invitation && (
            <>
              <p>
                Pasale este código a <strong>{invitation.name}</strong> por un canal privado: quien lo tenga se sienta a la mesa
                con ese nombre. Si cerrás y volvés a abrir Salas, la dirección cambia y hay que crear la invitación de nuevo.
              </p>
              <textarea className="mono" rows={3} readOnly value={invitation.code} aria-label="Código de invitación" onFocus={(event) => event.target.select()} />
              <CopyButton text={invitation.code} label="Copiar código" />
            </>
          )}
        </section>
      )}
      {status?.outlet && status.voices.length > 0 && (
        <section className="dialog-block" aria-labelledby="mesa-voices-title">
          <h3 id="mesa-voices-title">Salas invitadas</h3>
          <ul className="voices">
            {status.voices.map(({ id, name, joined }) => (
              <li key={id}>
                <span>
                  <strong><bdi>{name}</bdi></strong> <span className="muted">{joined ? 'está en la mesa' : 'todavía no entró'}</span>
                </span>
                <span className="voice-actions">
                  <button
                    className="small"
                    disabled={busy || !status.outlet?.ready}
                    aria-label={`Crear un código nuevo para ${name}`}
                    onClick={() => run(async () => setInvitation(await inviteToMetasala(room.id, { voiceId: id })))}
                  >
                    Código nuevo
                  </button>
                  <button
                    className="small danger"
                    disabled={busy}
                    aria-label={`Quitar a ${name} de la mesa`}
                    onClick={() =>
                      run(async () => {
                        onStatus((await removeFromMetasala(room.id, id)).status);
                        setInvitation((shown) => (shown?.name === name ? null : shown));
                      })
                    }
                  >
                    Quitar
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <p className="muted">Un código nuevo anula el anterior de esa sala. Quitarla le cierra la entrada: para volver hay que invitarla de nuevo, y entra como una sala nueva.</p>
        </section>
      )}
      {status && (
        <section className="dialog-block" aria-labelledby="mesa-leave-title">
          <h3 id="mesa-leave-title">Salir</h3>
          <p className="muted">
            {status.role === 'host'
              ? 'La mesa se cierra para todas las salas: sus códigos dejan de valer y no se puede volver a abrir.'
              : 'La sala deja de recibir lo que se diga en la mesa. Para volver hace falta una invitación nueva.'}
          </p>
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
            Salir de la mesa
          </button>
        </section>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
    </Dialog>
  );
}
