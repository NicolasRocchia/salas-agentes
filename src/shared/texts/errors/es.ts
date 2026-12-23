import type { HoleKinds } from './kinds.ts';

export const errors = {
  internal: 'Error interno del servidor.',
  client_id_reused: 'Ese client_id ya se usó con otro mensaje.',
  not_own: 'Eso no es algo que esta sala haya mandado a la mesa y esté esperando volver.',
} as const;

// Un hueco que no figura acá recibe un texto.
export const holes = {} as const satisfies HoleKinds<typeof errors>;
