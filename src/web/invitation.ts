import type { InvitationStatus, InvitationTicket } from '../shared/invitations.ts';
import type { Texts } from '../shared/texts/index.ts';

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

export const isWaiting = (step: Step) => step === 'waiting' || step === 'slow';

export function describeStep(t: Texts['invitation'], attempt: Attempt, step: Step): string {
  const name = attempt.status?.state === 'joined' ? attempt.status.agent.name : '';
  const opened = attempt.how === 'opened';
  switch (step) {
    case 'creating':
      return t.creating;
    case 'waiting':
      return opened ? t.opening : t.copy[attempt.copy];
    case 'slow':
      return opened ? t.slowOpened : t.slowCopied;
    case 'joined':
      return t.joined({ name });
    case 'left':
      return t.left({ name });
    case 'expired':
      return t.expired;
    case 'gone':
      return t.gone;
    case 'full':
      return t.full;
  }
}
