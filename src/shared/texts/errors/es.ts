import type { HoleKinds } from './kinds.ts';

export const errors = {
  internal: 'Error interno del servidor.',
  origin_not_allowed: 'Origen no permitido.',
  // Lo que responde la entrada de los agentes a quien llega sin un token que valga.
  token_invalid: 'Token no válido.',
  // Lo que responde la entrada para otras salas, la que una mesa publica en internet, a lo que no atiende o cuando recibe demasiado.
  entrance_not_found: 'No existe.',
  entrance_busy: 'La entrada está recibiendo demasiados pedidos. Probá de nuevo en un rato.',
  client_id_reused: 'Ese client_id ya se usó con otro mensaje.',
  not_own: 'Eso no es algo que esta sala haya mandado a la mesa y esté esperando volver.',
  // Lo recibe un invitado de otra sala que dice de qué sala viene su mensaje sin ser quien representa a la mesa.
  outside_only_convener: 'Solo el participante que representa a la mesa puede decir de qué sala viene un mensaje.',
  // Cada sala llega en su renglón, con el salto de línea adelante: sin salas, el título queda solo.
  room_not_found: 'No existe esa sala.\nSalas disponibles:{rooms}',
  room_name_shared: 'Hay varias salas con ese nombre: usá el id.\nSalas disponibles:{rooms}',
  room_missing: 'La sala no existe.',
  // Lo que lee un agente conectado por su cuenta cuando nombra una sala o usa una donde no está. La última también la lee un invitado de otra sala antes de entrar. Cada sala llega en su renglón, con el salto de línea adelante. room_join es una herramienta.
  room_name_was_shared: 'Ese nombre es o fue de varias salas en las que entraste: usá el id.{rooms}',
  room_left: 'Ya no estás en esa sala. Dejá de escuchar y avisale a la persona. Volvé a entrar solo si te lo pide.',
  room_not_joined: 'Todavía no entraste a esa sala. Usá room_join primero.',
  // La credencial de un agente conectado por su cuenta: el token de su conexión, o la key que le devuelve room_join y pasa en cada llamada. room_join es una herramienta y name, su parámetro para el nombre. La primera también la lee un invitado de otra sala.
  token_no_longer_valid: 'Tu token ya no es válido.',
  key_missing: 'Falta la key que te devolvió room_join. Si todavía no entraste, usá room_join con un nombre.',
  key_invalid: 'Esa key no es válida. Copiala como te la dio room_join. Si la perdiste, entrá de nuevo con otro nombre y sin key.',
  key_other_agent: 'Esa key es de otro agente: tu conexión ya tiene un token propio.',
  join_name_missing: 'Elegí un nombre y pasalo en name. Si ya entraste antes, pasá tu key.',
  // {name} es el nombre con el que ese agente ya entró.
  join_name_other: 'Ya sos {name}: entrá sin name.',
  // Al quitar de la sala a un participante, cuando es la propia persona.
  person_cannot_leave: 'No podés quitarte de la sala.',
  agent_not_in_room: 'Ese agente no está en la sala.',
  room_externals_full: { other: 'La sala ya tiene {count} agentes conectados por su cuenta. La persona puede quitar alguno.' },
  turn_not_retryable: 'Ese turno no se puede reintentar.',
  agent_muted: '{name} está en silencio.',
  room_stopped: 'La sala está frenada. Escribí algo para que sigan.',
  // Al querer cambiar algo en una sala archivada. También lo lee un agente que quiere entrar.
  room_archived: 'La sala está archivada: no se puede entrar ni cambiar nada hasta restaurarla.',
  // Lo lee un agente que escuchaba la sala, o que quiere escucharla.
  wait_archived: 'La persona archivó la sala. Dejá de escuchar. Volvé a escuchar solo si te lo pide.',
  archive_in_metasala: 'Esta sala pertenece a una mesa. Para archivarla, salí antes de la mesa.',
  archive_cuts: 'Algo empezó en la sala mientras la archivabas. Si querés cortarlo, archivala de nuevo.',
  // Lo que recibe un agente cuando la sala no le deja publicar. La pantalla lo muestra cuando eso frena lo que baja de una mesa.
  post_paused: 'La sala está en pausa: no se publicó. Podés seguir leyendo.',
  post_muted: 'Estás en silencio en esta sala: no se publicó. Podés seguir leyendo.',
  post_stopped: 'La sala está detenida hasta que escriba la persona: no se publicó. Podés seguir leyendo.',
  post_blind: 'Hay una ronda a ciegas en curso: no se publicó. Podés seguir leyendo.',
  post_not_called: 'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se publicó. Podés seguir leyendo.',
  post_limit: 'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se publicó. Podés seguir leyendo.',
  // {name} es el agente que está respondiendo en su turno.
  post_last_slot_taken: 'El último lugar de la ronda es de {name}, que está pensando: no se publicó.',
  // Al publicar un mensaje con imágenes del repo, por lo que pasó mientras se leían.
  post_repo_changed: 'El repo de la sala cambió mientras leías las imágenes: no se publicó.',
  post_left_room: 'Ya no estás en esa sala: no se publicó.',
  // Lo que recibe un agente conectado por su cuenta cuando la sala no le deja cambiar el documento ni el repo. Los motivos son los de publicar, más el del mensaje que llegó de otra sala.
  save_paused: 'La sala está en pausa: no se guardó. Podés seguir leyendo.',
  save_muted: 'Estás en silencio en esta sala: no se guardó. Podés seguir leyendo.',
  save_stopped: 'La sala está detenida hasta que escriba la persona: no se guardó. Podés seguir leyendo.',
  save_blind: 'Hay una ronda a ciegas en curso: no se guardó. Podés seguir leyendo.',
  save_not_called: 'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se guardó. Podés seguir leyendo.',
  save_limit: 'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se guardó. Podés seguir leyendo.',
  save_outside: 'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se guardó. Podés seguir leyendo.',
  // Cuando la persona escribió después de que el agente empezó a preparar el cambio.
  save_round_over: 'La persona escribió mientras tanto: no se guardó. Leé lo nuevo y volvé a intentarlo.',
  // Los mismos motivos, cuando ese agente quiere proponer un commit.
  commit_request_paused: 'La sala está en pausa: no se propuso. Podés seguir leyendo.',
  commit_request_muted: 'Estás en silencio en esta sala: no se propuso. Podés seguir leyendo.',
  commit_request_stopped: 'La sala está detenida hasta que escriba la persona: no se propuso. Podés seguir leyendo.',
  commit_request_blind: 'Hay una ronda a ciegas en curso: no se propuso. Podés seguir leyendo.',
  commit_request_not_called: 'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se propuso. Podés seguir leyendo.',
  commit_request_limit: 'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se propuso. Podés seguir leyendo.',
  commit_request_outside: 'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se propuso. Podés seguir leyendo.',
  commit_request_round_over: 'La persona escribió mientras tanto: no se propuso. Leé lo nuevo y volvé a intentarlo.',
  // Y cuando quiere pedir una corrida.
  run_request_paused: 'La sala está en pausa: no se pidió. Podés seguir leyendo.',
  run_request_muted: 'Estás en silencio en esta sala: no se pidió. Podés seguir leyendo.',
  run_request_stopped: 'La sala está detenida hasta que escriba la persona: no se pidió. Podés seguir leyendo.',
  run_request_blind: 'Hay una ronda a ciegas en curso: no se pidió. Podés seguir leyendo.',
  run_request_not_called: 'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se pidió. Podés seguir leyendo.',
  run_request_limit: 'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se pidió. Podés seguir leyendo.',
  run_request_outside: 'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se pidió. Podés seguir leyendo.',
  run_request_round_over: 'La persona escribió mientras tanto: no se pidió. Leé lo nuevo y volvé a intentarlo.',
  // El cupo de un agente conectado por su cuenta, cuando se le agota: cuánto lee del repo y cuántas veces edita el repo o el documento. Cada frase es una oración entera; las dos que empiezan con quota_exhausted arman el mensaje con las otras.
  quota_spent_repo_read: 'Se agotó tu cupo de lectura del repo (200.000 bytes).',
  quota_spent_repo_edit: 'Se agotó tu cupo de edición del repo (100 ediciones).',
  quota_spent_doc_edit: 'Se agotó tu cupo de edición del documento (10 ediciones).',
  // Por qué el cupo no se repone solo, o en cuánto se repone.
  quota_frozen_limited: 'La sala tiene tope: el cupo se llena cuando escribe la persona; si quita el tope, empieza a reponerse solo.',
  quota_frozen_paused: 'El cupo no se renueva mientras la sala esté en pausa.',
  quota_frozen_stopped: 'El cupo no se renueva mientras la sala esté detenida.',
  quota_frozen_muted: 'El cupo no se renueva mientras estés en silencio.',
  quota_refills_in: { one: 'Se renueva solo: podés reintentar en {count} segundo.', other: 'Se renueva solo: podés reintentar en {count} segundos.' },
  // {spent} es una de las tres primeras; {state}, una de las cuatro que dicen por qué no se repone; {refill}, la que dice en cuánto. wait y read son herramientas; timeout y until, parámetros de wait. {until} es una hora exacta, como 2026-12-30T03:15:00.000Z.
  quota_exhausted_frozen:
    '{spent} {state} Seguí escuchando con wait y un timeout de hasta 200: puede no avisar del cambio de esa condición. Cada vez que vuelva sin novedades, llamá a read y comprobá si cambió. Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.',
  quota_exhausted_refilling:
    '{spent} {refill} Seguí escuchando con wait y until={until}: si vuelve antes, aunque sea vacío, pedí la misma hora. El plazo puede cambiar si otra sesión tuya consume. No hace falta pedirle a la persona que escriba. Antes de reintentar, leé las novedades con read y comprobá que la tarea sigue vigente. Los permisos se revisan otra vez. No publiques un aviso por cada espera: avisá solo si alguien espera tu resultado.',
  // Cuando lo que pide no entraría ni con el cupo lleno.
  quota_over_capacity: 'La operación supera la capacidad del cupo. Pedí una respuesta más chica.',
  // El motivo del mensaje que llegó de otra sala, para un agente que lanza la app, en su turno: al guardar, al proponer un commit y al pedir una corrida.
  turn_save_outside: 'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se guardó.',
  turn_commit_request_outside: 'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se propuso.',
  turn_run_request_outside: 'Llegó un mensaje de otra sala después del último de la persona. Podés opinar; para modificar algo, esperá a que ella escriba: no se pidió.',
  // Lo que lee un agente que lanza la app cuando su turno ya no le deja hacer algo. send es una herramienta.
  turn_over: 'Tu turno ya terminó.',
  turn_answered: 'Ya respondiste en este turno. Terminá sin agregar nada.',
  turn_passed: 'Ya pasaste en este turno. Terminá sin agregar nada.',
  blind_no_changes: 'En una ronda a ciegas no se edita ni se piden corridas. Respondé con send.',
  room_at_limit: 'La sala llegó al tope. Escribí algo, o subí o quitá el tope en las reglas.',
  blind_round_over: 'La ronda a ciegas ya terminó. Mencioná a {name} para que responda viendo las demás respuestas.',
  // Lo que ve la persona cuando pide una ronda a ciegas y no puede empezar. {limit} es el tope de mensajes por ronda de la sala: un número.
  blind_round_already: 'Ya hay una ronda a ciegas en curso.',
  blind_round_turns_running: 'Para empezar una ronda a ciegas, esperá a que terminen los turnos o detené la sala.',
  blind_round_run_running: 'Para empezar una ronda a ciegas, esperá a que termine el comando en curso.',
  blind_round_too_few: 'Una ronda a ciegas necesita al menos dos agentes que lance la app y no estén en silencio. Mencionalos, o no menciones a nadie para convocar a todos.',
  blind_round_over_limit: { other: 'El tope por ronda es {limit} y convocaste a {count} agentes. Subilo en las reglas de la sala.' },
  // Al publicar. {name} es el nombre mencionado, como se escribió; {names}, los participantes, separados por comas.
  mention_not_in_room: '"{name}" no está en la sala. Participantes: {names}.',
  // Lo ve la persona cuando menciona a alguien que estuvo en la sala y ya no está.
  mention_gone: '{name} ya no está en la sala. Si querés escribir su nombre, sacale el @.',
  empty_message: 'Escribí algo o adjuntá una imagen.',
  // Lo que lee un agente cuando manda un mensaje con un pedido para la persona. ask es el parámetro donde va el pedido; {length} y {max}, cantidades de caracteres.
  ask_empty: 'El pedido está vacío: no se publicó nada. Escribí en ask qué necesitás de la persona, o no lo mandes.',
  ask_too_long: 'El pedido tiene {length} caracteres y el máximo es {max}: no se publicó nada. Acortalo y dejá el detalle en el mensaje.',
  // Al retirar un pedido con ask_done. seq es el número del mensaje que lo abrió; open_ask, el campo donde figura el pedido abierto.
  ask_not_yours: 'Ese seq no es de un pedido tuyo en esta sala. Tu pedido abierto, si tenés uno, figura en open_ask.',
  // wait es la herramienta con la que un agente espera novedades de la sala.
  wait_rejoined: 'Saliste de la sala y volviste a entrar, así que esta espera terminó. Si seguís escuchando, llamá otra vez a wait.',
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
  metasala_already: 'Esta sala ya pertenece a una mesa. Para cambiarla, salí antes de esa.',
  // La sala tiene un participante que la une a una mesa, sumado por fuera de la pantalla.
  metasala_convener_present: 'Esa sala ya pertenece a una mesa. Para cambiarla, quitá antes a su participante.',
  metasala_joining: 'Esta sala ya se está uniendo a una mesa. Esperá a que termine.',
  metasala_left_meanwhile: 'La sala salió de la mesa mientras se conectaba. No se volvió a unir.',
  metasala_old_link: 'Esta sala se unió a la mesa con una versión anterior de Salas. Salí de la mesa y entrá de nuevo con el código.',
  metasala_host_only: 'Eso lo hace la sala que creó la mesa.',
  metasala_voice_missing: 'Esa sala no está en esta mesa.',
  metasala_outlet_opening: 'La salida a internet todavía se está abriendo. Probá de nuevo en unos segundos.',
  metasala_code_invalid: 'Ese código de invitación no es válido. Copialo entero, como te lo pasaron.',
  metasala_code_version: 'Ese código lo generó otra versión de Salas. Las dos PCs tienen que tener la misma: actualizalas y pedí un código nuevo.',
  metasala_code_other_voice: 'Ese código es de otra sala de la mesa. Si a esta la quitaron y la volvieron a invitar, salí de la mesa y entrá de nuevo con ese código.',
  // {reason} es otra frase de este catálogo, entera: por qué no se pudo.
  metasala_join_failed: 'No se pudo entrar a la mesa. {reason}',
  metasala_join_unreachable: 'No se pudo entrar a la mesa. {reason} Si el código es de recién, probá de nuevo en un minuto.',
  metasala_connecting: 'Conectando…',
  metasala_unreachable: 'No se pudo llegar a la PC que guarda la mesa. Puede estar apagada o haber cambiado de dirección.',
  metasala_invitation_expired: 'La invitación ya no vale. Pedile una nueva a quien creó la mesa.',
  metasala_busy: 'La mesa está recibiendo demasiados pedidos. Reintentando.',
  // {status} es el número con que respondió la otra PC, como 500.
  metasala_answered_status: 'La mesa respondió {status}.',
  metasala_too_much_data: 'La mesa respondió con más datos de los que se aceptan.',
  metasala_unreadable: 'La mesa respondió algo que esta versión de Salas no entiende.',
  metasala_refused: 'La mesa rechazó el pedido.',
  metasala_other_version: 'La PC que guarda la mesa tiene otra versión de Salas. Las dos tienen que tener la misma.',
  metasala_other_identity: 'La mesa respondió como otra sala. Pedile un código nuevo a quien la creó.',
  // {reason} es otra frase de este catálogo, entera: por qué la sala no recibe lo que le llega de la mesa.
  metasala_lower_waiting: 'Lo que baja está esperando: {reason}',
  metasala_outlet_missing: 'No encontré cloudflared, el programa que abre la salida a internet. Si instalaste Salas, volvé a instalarla. Si la corrés desde el código, instalá cloudflared.',
  // {detail} es lo que informó el sistema, sin traducir.
  metasala_outlet_failed: 'No se pudo abrir la salida a internet: {detail}',
  metasala_outlet_cut: 'Se cortó la salida a internet. Reintentando.',
  metasala_door_failed: 'No se pudo abrir la entrada para otras salas: {detail}',
  raise_not_open: 'Esa propuesta ya no está pendiente: se mandó o se descartó.',
  raise_empty: 'Escribí algo para mandar a la mesa.',
  raise_too_long: { other: 'A la mesa van hasta {count} caracteres por mensaje.' },
  // Lo que recibe un agente conectado por su cuenta cuando quiere proponer un texto para la mesa y la sala no lo deja, sea o no el vocero. Los motivos son los de publicar.
  raise_request_paused: 'La sala está en pausa: no se propuso.',
  raise_request_muted: 'Estás en silencio en esta sala: no se propuso.',
  raise_request_stopped: 'La sala está detenida hasta que escriba la persona: no se propuso.',
  raise_request_blind: 'Hay una ronda a ciegas en curso: no se propuso.',
  raise_request_not_called: 'Nadie te convocó desde el último mensaje de la persona. Esperá a que te mencionen: no se propuso.',
  raise_request_limit: 'Los agentes llegaron al tope de la ronda y la sala espera a la persona: no se propuso.',
  // Lo que lee un agente cuando propone un texto para la mesa y no se puede. {max} es el máximo de caracteres: un número, como 20000.
  raise_request_invalid: 'Una propuesta lleva texto, de hasta {max} caracteres.',
  raise_request_not_spokesperson: 'No sos el vocero de esta sala: la persona no te eligió para proponer textos para la mesa. No se propuso.',
  raise_requests_full: { other: 'Ya propusiste {count} textos para la mesa desde el último mensaje de la persona: no se propuso.' },
  raise_request_turn_over: 'Ya terminaste este turno: no se propuso.',
  // Después de los dos puntos va lo de login de ese programa, de agentSetup.programs.
  claude_code_logged_out: 'Falta iniciar sesión en Claude Code: abrí una terminal, corré "claude" y usá /login.',
  codex_logged_out: 'Falta iniciar sesión en Codex: abrí una terminal y corré "codex login".',
  // Lo que impide usar un programa. {program} es su nombre, como Claude Code; {command}, lo que se escribe en la terminal para abrirlo; {path}, dónde está en esta PC.
  program_not_found: 'No encontré {program}. Instalalo y comprobá que "{command}" funcione en una terminal.',
  program_no_version: 'Encontré {program} en {path}, pero no respondió a --version.',
  // {output} es lo que respondió el programa, sin traducir.
  program_version_unreadable: 'Encontré {program} en {path}, pero no entendí su versión: "{output}".',
  // {minimum} y {version} son números de versión, como 2.1.259.
  claude_code_outdated:
    'Hace falta Claude Code {minimum} o posterior y encontré la {version} en {path}. Corré "claude update" o, si lo instalaste con WinGet, "winget upgrade Anthropic.ClaudeCode".',
  codex_outdated: 'Hace falta Codex CLI {minimum} o posterior y encontré la {version} en {path}. Corré "codex update".',
  agent_kind_unavailable: 'Ese tipo de agente no está disponible.',
  name_invalid: { other: 'El nombre lleva hasta {count} letras, números o guiones, sin espacios.' },
  agent_name_other_kind: '"{name}" ya existe y es de otro tipo. Elegí otro nombre.',
  name_taken: 'Ya hay un participante llamado "{name}". Elegí otro nombre.',
  // Al crear un agente conectado por su cuenta. Lo lee quien usa «npm run agente» en una terminal, o el agente que entra a una sala con un nombre ya tomado. {free} es un nombre que está libre.
  agent_name_taken: 'Ya existe "{name}". Elegí otro nombre, por ejemplo "{free}".',
  // Al crear un invitado para una sala, que se indica por su nombre o por su id. Lo lee quien usa «npm run agente» en una terminal. Una mesa también crea invitados, pero para una sala que existe: ahí no deberían verse.
  guest_room_shared: 'Hay varias salas con ese nombre: usá el id.',
  guest_room_missing: 'No existe esa sala.',
  // Al renovar un token con «npm run agente»: lo lee quien usa ese comando en una terminal. --remoto es una de sus opciones.
  external_agent_missing: 'No hay un agente externo llamado "{name}".',
  guest_token_needs_remote: '"{name}" es un invitado: su token se renueva con --remoto.',
  // Al volver a invitar a una mesa a una sala que ya tenía credencial. No debería verse: la pantalla elige entre los invitados que hay.
  guest_missing: 'Ese invitado no existe.',
  // Lo que lee un invitado, cuya credencial vale para una sola sala. Cuando nombra otra, no se le dice cuáles hay. Estas y las de sus cupos también pueden llegar a una persona: cuando el invitado es la Salas de otra PC, que entra por una mesa, esa PC le muestra el rechazo como llegó.
  guest_other_room: 'No existe esa sala.',
  guest_cannot_return: 'Un invitado que salió de la sala no vuelve con la misma credencial.',
  guest_removed: 'El dueño de la sala te quitó. Para volver necesitás una credencial nueva.',
  // Los cupos de un invitado: lo que pide, lo que publica y las esperas que deja abiertas. Las dos que empiezan con «Esta sala» cuentan lo de todos los invitados de la sala.
  guest_asked_too_fast: 'Hiciste muchos pedidos seguidos. Probá de nuevo en un minuto.',
  guest_sent_too_fast: 'Mandaste muchos mensajes seguidos. Probá de nuevo en un minuto.',
  guest_room_sent_too_fast: 'Esta sala recibió muchos mensajes seguidos. Probá de nuevo en un minuto.',
  guest_room_text_full: 'Esta sala recibió mucho texto en la última hora. Probá de nuevo más tarde.',
  guest_waits_full: 'Ya tenés esperas abiertas. Seguí con esas.',
  model_invalid: { other: 'Ese nombre de modelo no vale: lleva hasta {count} letras de la a a la z, números o los signos . _ : / [ ] -, y empieza con una letra o un número.' },
  // Al abrir un chat nuevo en otra ventana. Un intento es cada vez que la persona lo pide.
  chat_id_invalid: 'Identificador inválido.',
  chat_invitation_invalid: 'Invitación inválida.',
  chat_attempt_other: 'Ese intento corresponde a otro chat.',
  chat_openings_full: 'Hay demasiadas aperturas recientes. Esperá un momento.',
  chat_windows_only: 'Esta apertura está disponible en Windows.',
  chat_program_missing: 'No encontré el programa. Instalalo y volvé a intentar.',
  chat_unconfirmed: 'No pude confirmar que se abrió. Fijate si ya está la terminal. Si no, cerrá esta ventana y volvé a intentar.',
  // Con la invitación que le sirve a un chat para entrar a una sala.
  invitation_other_room: 'Ese intento corresponde a otra sala.',
  invitations_full: 'Hay demasiadas invitaciones recientes. Esperá un momento.',
  invitation_unavailable: 'La invitación ya no está disponible. Creá otra.',
  invitation_needs_code: 'Este intento tiene una invitación. Incluí su código al abrir la ventana.',
  invitation_other_attempt: 'La invitación corresponde a otro intento.',
  invitation_used_opening: 'La invitación ya se usó. Consultá el estado antes de abrir otra ventana.',
  // Estas tres las lee el agente que quiso entrar. La key es la credencial que recibió quien entró primero.
  invitation_used: 'La invitación ya se usó. No se recupera la key: quitá al agente sin conexión e invitá de nuevo.',
  invitation_missing: 'La invitación no existe para esta sala o ya no está disponible. Pedí otra.',
  invitation_expired: 'La invitación venció. Creá otra con un intento nuevo.',
  // Al crear la primera sala, desde la bienvenida. Un intento es un pedido de crearla; si se repite porque no llegó la respuesta, sigue siendo el mismo.
  first_room_closing: 'Salas se está cerrando.',
  first_room_attempt_other: 'Ese intento corresponde a otra sala.',
  first_room_attempts_full: 'Hay demasiados intentos recientes. Esperá un momento.',
  // Al conectar un programa con Salas desde su tarjeta, o al actualizar o quitar esa conexión. {program} es su nombre, como Claude Code.
  connection_program_missing: 'Falta instalar {program} en esta PC.',
  connection_unreadable: 'No pude revisar la configuración de {program}. No se cambió nada.',
  connection_other_same_name: '{program} ya tiene otra conexión con ese nombre. Salas no la reemplaza.',
  connection_changed: 'La conexión cambió mientras mirabas esto. Revisala de nuevo.',
  connection_changed_untouched: 'La conexión de {program} cambió mientras mirabas esto. No se cambió nada.',
  connection_not_ours: 'La conexión de {program} no es la que escribe Salas. No se quitó nada.',
  connection_not_applied: '{program} no aplicó el cambio.',
  connection_closing: 'Salas se está cerrando. No se cambió nada.',
  connection_update_not_applied: '{program} no aplicó el cambio. La conexión quedó como estaba.',
  // Conectar es el botón de la tarjeta, que dice «Conectar» y el nombre del programa.
  connection_lost: '{program} quedó sin la conexión a Salas. Tocá Conectar para agregarla.',
  connection_changed_midway: 'La conexión de {program} cambió en el medio. Salas no tocó la nueva: revisala.',
  connection_recheck_failed: 'No pude volver a revisar la configuración de {program}. Puede haber quedado sin la conexión a Salas.',
  // El documento de la sala, al guardarlo o al volver a una versión. {version} es un número de versión.
  document_changed: 'El documento cambió: ahora es la versión {version}. No se guardó nada.',
  document_version_missing: 'Esa versión no existe.',
  // El número va como se escribe en cada idioma: en inglés, 100,000.
  document_too_long: 'El documento pasa el máximo de 100.000 caracteres.',
  document_not_text: 'El documento no es texto.',
  document_fence_open: 'Hay un bloque de código sin cerrar.',
  document_section_repeated: 'Hay dos secciones llamadas "{title}".',
  // Lo que lee un agente cuando cambia una sección del documento. content es el parámetro donde va el texto de la sección y doc_read, la herramienta que la lee; {count}, el máximo de caracteres del título.
  section_title_invalid: { other: 'El título va en una sola línea, sin ## y con hasta {count} caracteres.' },
  section_content_many: 'content lleva una sola sección, sin otros títulos ##. Para subtítulos usá ###.',
  section_would_be_empty: 'La sección quedaría vacía. Solo la persona puede borrar secciones.',
  section_too_long: 'No se guardó: la sección es tan larga que después no se podría leer entera. Dividila en varias.',
  section_changed: 'No se guardó: la sección ya existe y cambió, o no la leíste. Leela con doc_read y rehacé tu cambio sobre ese texto.',
  section_gone: 'No se guardó: esa sección ya no existe. Leé el documento con doc_read antes de seguir.',
  // En un turno, cuando el agente ya respondió, ya pasó o llegó al máximo de cambios al documento. send es una herramienta.
  doc_turn_answered: 'Ya respondiste en este turno: no se guardó. Terminá sin agregar nada.',
  doc_turn_passed: 'Ya pasaste en este turno: no se guardó. Terminá sin agregar nada.',
  doc_edits_full: { other: 'Llegaste a {count} ediciones en este turno. Respondé con send.' },
  // Al leer una sección que no está. {sections} son los títulos que hay, como los manda el servidor: ["Plan","Pendiente"].
  section_missing: 'No existe esa sección. Hay: {sections}.',
  // El archivo donde Salas guarda el documento, cuando alguien lo cambió con otro programa.
  document_file_changed: 'El archivo volvió a cambiar. Revisá la diferencia de nuevo.',
  document_file_too_large: 'El archivo es demasiado grande.',
  document_file_not_utf8: 'El archivo no está guardado como UTF-8.',
  // Un respaldo es una copia de ese archivo que Salas apartó. {name} es el nombre del archivo; {names}, uno o varios separados por comas.
  backup_missing: 'No existe el respaldo {name}.',
  backup_changed: 'El respaldo {name} cambió desde que lo viste. No se borró nada: revisalo de nuevo.',
  backups_not_deleted: 'No se pudo borrar {names}. Si otro programa lo tiene abierto, cerralo y probá de nuevo.',
  // Los cambios que un agente dejó pendientes en su copia del repo, cuando la persona los aplica, los commitea o los descarta.
  changes_turn_running: 'Se aplican o descartan sin ningún turno en curso: esperá a que termine, o cortalo.',
  changes_none: 'No hay cambios pendientes.',
  changes_stale: 'Los cambios ya no son los que estabas viendo. Revisalos de nuevo.',
  change_not_pending: 'Ese archivo no tiene cambios pendientes.',
  // {files} es cada archivo que no entra, con su motivo: van separados por punto y coma.
  apply_conflicts: { other: 'No se aplicó nada. Hay archivos con conflictos: {files}.' },
  // {path} es el nombre del archivo; {reason}, uno de los motivos de más abajo, los que empiezan con conflict_.
  conflict_in_file: '{path}: {reason}',
  apply_undone: 'No se pudieron aplicar los cambios, así que los deshice. Si tenés alguno de esos archivos abierto en otro programa, cerralo y probá de nuevo.',
  apply_not_undone: 'No se pudieron aplicar los cambios ni deshacerlos del todo. Mirá el aviso en el chat.',
  // {max} es un número, como 2000.
  commit_message_invalid: 'El mensaje del commit va sin caracteres invisibles ni espacios especiales, y con hasta {max} caracteres.',
  // Lo que frena una ronda a ciegas abierta: commitear, cambiar el repo o quién lo edita, y correr un comando.
  blind_round_running: 'Primero tiene que terminar la ronda a ciegas.',
  git_missing: 'No encontré Git. Instalalo y volvé a abrir la app.',
  // Al asociar un repo, o cuando un agente lo lee o lo edita, y Git tarda demasiado en responder.
  git_timed_out: 'Git no terminó a tiempo. Probá de nuevo.',
  // Por qué no se puede commitear. Merge, cherry-pick, revert, rebase, bisect, sparse checkout, staged e index.lock se dicen como en Git.
  commit_repo_unreadable: 'No se aplicó ni se commiteó nada: no se pudo leer el repo.',
  commit_git_timed_out: 'No se aplicó ni se commiteó nada: Git no terminó a tiempo. Probá de nuevo.',
  commit_unfinished_merge: 'No se aplicó ni se commiteó nada: el repo tiene un merge a medias. Terminalo o cancelalo primero.',
  commit_unfinished_cherry_pick: 'No se aplicó ni se commiteó nada: el repo tiene un cherry-pick a medias. Terminalo o cancelalo primero.',
  commit_unfinished_revert: 'No se aplicó ni se commiteó nada: el repo tiene un revert a medias. Terminalo o cancelalo primero.',
  commit_unfinished_rebase: 'No se aplicó ni se commiteó nada: el repo tiene un rebase a medias. Terminalo o cancelalo primero.',
  commit_unfinished_sequence: 'No se aplicó ni se commiteó nada: el repo tiene una secuencia de commits a medias. Terminalo o cancelalo primero.',
  commit_unfinished_bisect: 'No se aplicó ni se commiteó nada: el repo tiene un bisect a medias. Terminalo o cancelalo primero.',
  commit_git_busy: 'No se aplicó ni se commiteó nada: otro programa está usando Git en ese repo. Esperá a que termine; si no hay ninguno, quedó un index.lock de una caída.',
  commit_no_branch: 'No se aplicó ni se commiteó nada: no estás parado en una rama.',
  commit_no_commits: 'No se aplicó ni se commiteó nada: el repo todavía no tiene commits. Hacé el primero vos.',
  commit_sparse_checkout: 'No se aplicó ni se commiteó nada: el repo usa sparse checkout.',
  commit_unresolved: 'No se aplicó ni se commiteó nada: hay archivos con conflictos sin resolver.',
  commit_staged_unreadable: 'No se aplicó ni se commiteó nada: no se pudo leer lo que tenés preparado para commitear.',
  // {paths} son los archivos, separados por comas.
  commit_staged: 'No se aplicó ni se commiteó nada: ya tenés cambios preparados (staged) en {paths}. Commitealos o sacalos del index primero.',
  commit_branch_changed: 'No se aplicó ni se commiteó nada: la rama cambió desde que revisaste. Revisá los cambios de nuevo.',
  // Correr un comando en una copia del repo: lo pide el agente que edita, y la persona lo acepta o repite uno que ya aceptó.
  run_request_gone: 'Ese pedido ya no está vigente.',
  run_request_stale: 'Los cambios ya no son los del pedido. Pedile al agente que lo haga de nuevo.',
  run_command_not_accepted: 'Todavía no aceptaste ese comando para este repo.',
  run_request_waiting: 'Primero respondé el pedido del agente para correr un comando.',
  // {room} es el nombre de la sala donde está corriendo.
  run_busy: 'Ya hay un comando en curso en la sala {room}.',
  run_missing: 'Ese comando no existe.',
  // Lo que lee un agente cuando pide una corrida y no se puede. {max} es el máximo de caracteres del comando: un número, como 300.
  run_request_turn_over: 'Ya terminaste este turno: no se pidió.',
  run_request_not_editor: 'Solo quien edita el repo puede pedir una corrida.',
  run_command_invalid: 'El comando tiene que ir en una sola línea, sin caracteres invisibles ni espacios especiales, y con hasta {max} caracteres.',
  run_request_running: 'Ya hay una corrida en curso. Esperá su resultado.',
  // Al pedir con repo_run_result, una herramienta, cómo terminó una corrida: no hay ninguna reciente, o ninguna con ese id.
  run_result_missing: 'No hay una corrida reciente con esos datos en esta sala.',
  // Al armar la copia del repo donde corre el comando. {from} y {target} son rutas de esta PC.
  run_link_outside: '{from} es un enlace a {target}, fuera del repo. Instalá esa dependencia sin enlazarla.',
  app_closing: 'La app se está cerrando.',
  // El repo de la sala, en Ajustes: la carpeta que se asocia, quién la edita y qué conectados por su cuenta la leen.
  repo_path_not_absolute: 'Escribí la ruta completa de la carpeta.',
  repo_folder_not_found: 'No encontré esa carpeta.',
  repo_folder_not_trusted: 'Git no confía en esa carpeta porque es de otro usuario de esta PC.',
  repo_folder_not_git: 'Esa carpeta no es un repo de Git.',
  changes_pending: 'Primero aplicá o descartá los cambios pendientes.',
  repo_not_set: 'Primero asociá un repo.',
  editor_not_agent: 'Solo puede editar un agente de esta sala.',
  editor_is_guest: 'Un invitado de otra sala no puede editar el repo.',
  reader_is_guest: 'Un invitado de otra sala no lee el repo.',
  reader_is_launched: 'Los agentes que lanza la app ya pueden leer el repo.',
  reader_is_editor: 'Está editando el repo. Primero elegí a otro editor.',
  // El vocero es el agente que propone textos para la mesa.
  spokesperson_not_agent: 'El vocero tiene que ser un agente de esta sala.',
  // Al listar los archivos del repo, para un agente o para armar la copia donde corre un comando.
  repo_unreadable: 'No se pudo leer el repo. Puede que la carpeta ya no exista o que sea demasiado grande.',
  // Lo que lee un agente cuando lee el repo de la sala y no se puede. repo_list es una herramienta.
  room_without_repo: 'Esta sala no tiene un repo asociado.',
  repo_read_full: 'Llegaste al máximo de lectura del repo en este turno. Respondé con lo que ya leíste.',
  repo_changed_meanwhile: 'El repo de la sala cambió.',
  repo_file_missing: 'Ese archivo no existe o no se puede leer desde la sala. Usá repo_list para ver cuáles hay.',
  repo_file_too_large: 'El archivo es demasiado grande: supera 1 MB.',
  repo_file_not_text: 'El archivo no es de texto.',
  // Cuando pide leer desde una línea que el archivo no tiene.
  repo_file_lines: { one: 'El archivo tiene {count} línea.', other: 'El archivo tiene {count} líneas.' },
  repo_path_empty: 'No hay archivos que se puedan leer en esa ruta.',
  // El cursor es el texto que devuelve una búsqueda incompleta para pedir lo que falta.
  repo_cursor_invalid: 'Ese cursor no es válido.',
  // Al adjuntar a un mensaje una imagen que está en el repo. {path} es la ruta de la imagen; {problem}, lo que tiene: una de las frases de más arriba que empiezan con image_ o animation_.
  room_without_repo_images: 'Esta sala no tiene un repo asociado: no podés adjuntar imágenes.',
  repo_image_too_large: '{path} pasa de 5 MB.',
  repo_image_problem: '{path}: {problem}',
  // Lo que lee un agente que no es el editor del repo cuando quiere cambiar la copia; si se conectó por su cuenta, también cuando quiere proponer un commit o pedir una corrida.
  repo_not_editor: 'No podés editar el repo: la persona no te eligió para eso.',
  // Lo que lee un agente conectado por su cuenta cuando no puede usar el repo de la sala. send es una herramienta.
  repo_left_room: 'Ya no estás en esa sala.',
  repo_guest: 'Un invitado de otra sala no accede al repo.',
  repo_read_disabled: 'No tenés habilitada la lectura del repo. Pedísela a la persona con send.',
  // Lo que lee el agente que edita el repo cuando un cambio suyo no entra en su copia. old_text es un parámetro; repo_read y repo_edit, herramientas.
  edit_not_utf8: 'No se guardó: el archivo no está en UTF-8 y editarlo podría arruinar sus caracteres.',
  edit_text_invalid: 'No se guardó: el texto tiene caracteres que no son válidos.',
  edit_too_large: 'No se guardó: el archivo superaría 1 MB.',
  edit_mixed_line_endings: 'No se guardó: el archivo mezcla finales de línea de Windows y de Unix.',
  edit_old_text_missing: 'No se guardó: old_text no está en el archivo. Copialo tal cual de repo_read.',
  edit_old_text_repeated: 'No se guardó: old_text aparece más de una vez. Incluí más líneas de alrededor para que sea único.',
  edit_unchanged: 'No se guardó: el texto nuevo es igual al anterior.',
  edit_path_invalid: 'No se guardó: la ruta tiene que ser relativa al repo y tener nombres válidos en Windows.',
  edit_path_excluded: 'No se guardó: ese archivo está excluido de la sala, como las claves y los .env.',
  edit_path_too_long: 'No se guardó: la ruta es demasiado larga.',
  edit_folder_invalid: 'No se guardó: esa carpeta es un archivo, un enlace o no está dentro del repo.',
  edit_file_exists: 'No se guardó: ese archivo ya existe. Leelo con repo_read y cambialo con repo_edit.',
  edit_path_clash: 'No se guardó: esa ruta choca con otro archivo creado en la sala.',
  edit_git_ignored: 'No se guardó: Git ignora esa ruta.',
  edit_git_rejects_path: 'No se guardó: Git no acepta esa ruta.',
  edit_file_changed: 'No se guardó: el archivo cambió desde que lo leíste. Leelo de nuevo con repo_read.',
  edit_is_link: 'No se guardó: es un enlace simbólico.',
  // Lo que lee el agente que edita el repo cuando su cambio no se anota: terminó su turno, cambió el acceso o el archivo, o llegó a un máximo. send es una herramienta.
  edit_turn_over: 'Ya terminaste este turno: no se guardó. Terminá sin agregar nada.',
  edit_access_changed: 'La persona cambió el acceso al repo: no se guardó.',
  edit_turn_full: { other: 'Llegaste a {count} ediciones en este turno. Respondé con send.' },
  edit_pending_changed: 'No se guardó: el archivo cambió. Leelo de nuevo con repo_read.',
  edit_too_many_pending: 'No se guardó: hay demasiados cambios pendientes. Pedile a la persona que los aplique.',
  // Cuando quiere marcarlos como listos para aplicar. repo_changes es una herramienta y revision, un valor que devuelve.
  ready_unseen: 'No se guardó: para marcarlos como listos, leé la lista entera con repo_changes y pasá su revision. Si ya la habías leído, cambió: leela de nuevo.',
  // Cuando lee esa lista por partes, con cursor.
  changes_list_moved: 'Los cambios se modificaron mientras leías la lista. Empezala de nuevo, sin cursor.',
  // Lo que lee el agente que edita el repo cuando propone un mensaje de commit y no se puede.
  commit_request_turn_over: 'Ya terminaste este turno: no se propuso.',
  commit_request_not_editor: 'Solo quien edita el repo puede proponer un commit.',
  commit_request_no_changes: 'No hay cambios pendientes para commitear.',
  // Por qué un cambio pendiente no entra en la carpeta de la persona. Van en minúscula y sin punto: siguen a «Conflicto: » o al nombre del archivo.
  conflict_folder: 'la carpeta cambió o es un enlace',
  conflict_exists: 'ya existe en tu carpeta',
  conflict_missing: 'ya no está en tu carpeta',
  conflict_link: 'es un enlace',
  conflict_changed: 'cambió en tu carpeta',
  conflict_read_only: 'es de solo lectura',
  conflict_unreadable: 'no se pudo leer',
  conflict_no_repo: 'la sala no tiene un repo',
} as const;

// Un hueco que no figura acá recibe un texto.
export const holes = {
  ask_too_long: { length: 'number', max: 'number' },
  image_side_too_long: { width: 'number', height: 'number' },
  metasala_join_failed: { reason: 'problem' },
  metasala_join_unreachable: { reason: 'problem' },
  metasala_answered_status: { status: 'number' },
  metasala_lower_waiting: { reason: 'problem' },
  document_changed: { version: 'number' },
  apply_conflicts: { files: 'problems' },
  conflict_in_file: { reason: 'problem' },
  repo_image_problem: { problem: 'problem' },
  commit_message_invalid: { max: 'number' },
  run_command_invalid: { max: 'number' },
  blind_round_over_limit: { limit: 'number' },
  raise_request_invalid: { max: 'number' },
  quota_exhausted_frozen: { spent: 'problem', state: 'problem' },
  quota_exhausted_refilling: { spent: 'problem', refill: 'problem' },
} as const satisfies HoleKinds<typeof errors>;
