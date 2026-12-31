import type { Room } from './types.ts';

// Detener corta un turno, una corrida y a los que iban a seguir solos. En pausa o en el tope nadie sigue solo.
export const isMoving = ({ turn, run, queue, paused, status }: Room): boolean =>
  turn !== null || run?.state === 'running' || (queue.length > 0 && !paused && status !== 'limit');
