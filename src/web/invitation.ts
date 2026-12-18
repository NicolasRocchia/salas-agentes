import type { InvitationStatus, InvitationTicket } from '../shared/invitations.ts';

export const SLOW_MS = 60_000;

export interface Attempt {
  clientId: string;
  how: 'copied' | 'opened';
  ticket: InvitationTicket | null;
  status: InvitationStatus | null;
  problem: 'gone' | 'full' | 'offline' | null;
  startedAt: number;
  copy: 'pending' | 'done' | 'again' | 'failed';
}

export type Step = 'creating' | 'waiting' | 'slow' | 'joined' | 'left' | 'expired' | 'gone' | 'full';

export function stepOf({ ticket, status, problem, startedAt }: Attempt, now: number): Step {
  if (status?.state === 'joined') return status.agent.present ? 'joined' : 'left';
  if (problem === 'gone' || problem === 'full') return problem;
  if (!ticket) return 'creating';
  if (status?.state === 'expired' || Date.parse(ticket.expiresAt) <= now) return 'expired';
  return now - startedAt > SLOW_MS ? 'slow' : 'waiting';
}

export function withChanges(attempt: Attempt, changes: Partial<Attempt>): Attempt {
  const confirmed = attempt.status?.state === 'joined' && changes.status && changes.status.state !== 'joined';
  return { ...attempt, ...changes, ...(confirmed && { status: attempt.status }) };
}

const COPY_TEXT: Record<Attempt['copy'], string> = {
  pending: 'La invitación está lista, pero todavía no se copió.',
  done: 'Invitación copiada. Pegala en tu chat. Esperando que entre…',
  again: 'Copiada otra vez. Pegala en tu chat. Esperando que entre…',
  failed: 'No se pudo copiar. Copiala a mano y pegala en tu chat. Esperando que entre…',
};

export const isWaiting = (step: Step) => step === 'waiting' || step === 'slow';

export function describeStep(attempt: Attempt, step: Step): string {
  const name = attempt.status?.state === 'joined' ? attempt.status.agent.name : '';
  const opened = attempt.how === 'opened';
  switch (step) {
    case 'creating':
      return 'Preparando la invitación…';
    case 'waiting':
      if (opened) return 'Abriendo la ventana. Esperando que entre…';
      return COPY_TEXT[attempt.copy];
    case 'slow':
      return opened
        ? 'Todavía no entró. Fijate si el chat te pide confirmar la carpeta o iniciar sesión.'
        : 'Todavía no entró. Fijate si pegaste la invitación y si tu chat ve a Salas.';
    case 'joined':
      return `✓ Entró ${name}.`;
    case 'left':
      return `${name} entró, pero ya no está en la sala.`;
    case 'expired':
      return 'La invitación venció.';
    case 'gone':
      return 'Esta invitación ya no sirve.';
    case 'full':
      return 'Hay muchas invitaciones sin usar. Esperá unos minutos y probá de nuevo.';
  }
}
