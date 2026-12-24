import type { HoleKinds } from './kinds.ts';

export const errors = {
  internal: 'Error interno del servidor.',
  origin_not_allowed: 'Origen no permitido.',
  client_id_reused: 'Ese client_id ya se usó con otro mensaje.',
  not_own: 'Eso no es algo que esta sala haya mandado a la mesa y esté esperando volver.',
  // Cada sala llega en su renglón, con el salto de línea adelante: sin salas, el título queda solo.
  room_not_found: 'No existe esa sala.\nSalas disponibles:{rooms}',
  room_name_shared: 'Hay varias salas con ese nombre: usá el id.\nSalas disponibles:{rooms}',
  room_missing: 'La sala no existe.',
  agent_not_in_room: 'Ese agente no está en la sala.',
  turn_not_retryable: 'Ese turno no se puede reintentar.',
  agent_muted: '{name} está en silencio.',
  room_stopped: 'La sala está frenada. Escribí algo para que sigan.',
  room_at_limit: 'La sala llegó al tope. Escribí algo, o subí o quitá el tope en las reglas.',
  blind_round_over: 'La ronda a ciegas ya terminó. Mencioná a {name} para que responda viendo las demás respuestas.',
  empty_message: 'Escribí algo o adjuntá una imagen.',
  window_only: 'Eso se hace desde la ventana de Salas.',
  image_too_large: 'La imagen pasa de 5 MB.',
  image_not_file: 'Mandá la imagen como archivo.',
  image_empty: 'La imagen está vacía.',
  image_format: 'Solo se aceptan imágenes PNG, JPEG, WEBP o GIF.',
  image_mismatch: 'La imagen es {actual}, no {declared}.',
  image_damaged: 'La imagen está dañada o incompleta.',
  image_side_too_long: {
    one: 'La imagen mide {width}×{height}: el máximo es {count} píxel por lado.',
    other: 'La imagen mide {width}×{height}: el máximo es {count} píxeles por lado.',
  },
  animation_too_long: { one: 'La animación tiene más de {count} cuadro.', other: 'La animación tiene más de {count} cuadros.' },
  images_asked_too_fast: 'Pediste demasiadas imágenes seguidas. Esperá unos minutos.',
  images_sent_too_fast: 'Mandaste demasiadas imágenes seguidas. Esperá unos minutos.',
  images_full_unsaved: 'Se llenó el espacio para imágenes de Salas (1 GB). No se guardó.',
  images_full_unposted: 'Se llenó el espacio para imágenes de Salas (1 GB). No se publicó.',
  too_many_images: { one: 'Hasta {count} imagen por mensaje.', other: 'Hasta {count} imágenes por mensaje.' },
  image_repeated: 'Una imagen está repetida.',
  image_gone: 'Una de las imágenes ya no se puede enviar. Volvé a adjuntarla.',
  image_not_found: 'Esa imagen no existe en esta sala.',
  alerts_app_only: 'Los avisos de Windows se eligen desde la app de Salas.',
  connections_app_only: 'Para conectar con un botón, usá la app de Salas.',
  chat_app_only: 'Abrí Salas en la app de Windows para iniciar un chat.',
  picker_app_only: 'Escribí la ruta: el selector solo está en la app de escritorio.',
  metasala_entry: 'A una mesa se entra con una credencial de invitado.',
  metasala_no_stop: 'Una mesa no se detiene, porque solo la persona podría reanudarla y ahí no escribe. Pausala.',
  metasala_rooms_removal: 'Las salas de una mesa se quitan desde «Mesa».',
  metasala_no_writing: 'En una mesa no se escribe: se le habla desde la sala que pertenece a ella.',
  not_in_metasala: 'Esta sala no pertenece a una mesa.',
  raise_not_open: 'Esa propuesta ya no está pendiente: se mandó o se descartó.',
  raise_empty: 'Escribí algo para mandar a la mesa.',
  raise_too_long: { other: 'A la mesa van hasta {count} caracteres por mensaje.' },
  // Después de los dos puntos va lo de login de ese programa, de agentSetup.programs.
  claude_code_logged_out: 'Falta iniciar sesión en Claude Code: abrí una terminal, corré "claude" y usá /login.',
  codex_logged_out: 'Falta iniciar sesión en Codex: abrí una terminal y corré "codex login".',
} as const;

// Un hueco que no figura acá recibe un texto.
export const holes = {
  image_side_too_long: { width: 'number', height: 'number' },
} as const satisfies HoleKinds<typeof errors>;
