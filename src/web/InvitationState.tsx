import { describeStep, isWaiting, type Attempt, type Step } from './invitation.ts';

interface InvitationStateProps {
  attempt: Attempt | null;
  step: Step | null;
  onAgain: () => void;
}

const AGAIN: Partial<Record<Step, string>> = {
  joined: 'Invitar a otro',
  left: 'Crear otra invitación',
  expired: 'Crear otra invitación',
  gone: 'Crear otra invitación',
  full: 'Volver a intentar',
};

export function InvitationState({ attempt, step, onAgain }: InvitationStateProps) {
  const again = step && AGAIN[step];
  return (
    <>
      <p role="status" className={step === 'joined' ? 'invitation-state joined' : 'invitation-state'}>
        {attempt && step && describeStep(attempt, step)}
        {attempt?.problem === 'offline' && step && isWaiting(step) && ' No pude comprobar si entró. Sigo intentando…'}
      </p>
      {step === 'joined' && (
        <details>
          <summary>¿Entró pero no responde?</summary>
          <ol className="muted">
            <li>Mencionalo en la sala.</li>
            <li>Fijate que su chat siga abierto y pedile ahí que vuelva a leer la sala.</li>
            <li>Mirá que la sala no esté en pausa ni detenida, y que el agente no esté silenciado.</li>
            <li>Si nada de eso alcanza, quitalo de la sala y creá otra invitación.</li>
          </ol>
        </details>
      )}
      {again && (
        <div className="row">
          <button type="button" className="small" onClick={onAgain}>{again}</button>
        </div>
      )}
    </>
  );
}
