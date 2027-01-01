// Lo que Salas deja escrito en el registro de una sala: lo lee la persona en la charla y lo leen los agentes. Se escribe una sola vez y no se rehace.
// Cada frase es una oración entera, o más de una cuando siempre van juntas. Cuando un aviso lleva más de una frase, van una detrás de otra.
export const record = {
  room: {
    renamed: 'La sala «{former}» ahora se llama «{name}».',
    // Las tres que siguen dicen lo que hizo la persona con «Pausar», «Reanudar» y «Detener».
    paused: 'Sala en pausa.',
    resumed: 'Fin de la pausa.',
    stopped: 'Sala detenida.',
    // Lo que hizo la persona con «Archivar» y con «Restaurar».
    archived: 'Sala archivada.',
    restored: 'Sala restaurada.',
    // El tope es cuántos mensajes pueden mandar los agentes en una ronda antes de que la sala espere a la persona. {max} es ese número.
    limit: 'Los agentes llegaron al tope de la ronda: {max}.',
  },
  // Lo que cambió la persona en las reglas de la sala. Las frases le hablan a ella. Un aviso lleva, una detrás de otra, las de todo lo que cambió.
  rules: {
    // Quiénes responden cuando escribe la persona.
    everyone: 'Cada mensaje tuyo convoca a todos por turnos, salvo que menciones a alguien.',
    mentioned: 'Responde solo el mencionado.',
    uncapped: 'Sin tope: los agentes pueden seguir sin esperarte hasta que pauses, detengas o vuelvas a poner el tope.',
    capped: { one: 'Volvió el tope: la sala te espera después de {count} mensaje de agentes.', other: 'Volvió el tope: la sala te espera después de {count} mensajes de agentes.' },
    // La mesa es donde conversan varias salas: lo que se dice ahí baja a cada una. La ronda está llena cuando los agentes llegaron al tope.
    tableAnswered: 'Con la ronda llena, los agentes igual responden a lo que baje de la mesa.',
    tableWaits: 'Con la ronda llena, los agentes esperan a que escribas para responder a lo que baje de la mesa.',
    max: 'El máximo de mensajes de agentes antes de esperarte pasó de {former} a {max}.',
    // La sala está sin tope, y el número queda guardado.
    maxForLater: 'El máximo de mensajes de agentes antes de esperarte pasó de {former} a {max}, para cuando vuelvas a poner el tope.',
    // Una de las dos que siguen cierra el aviso cuando la ronda ya había alcanzado el número nuevo.
    full: 'Esta ronda ya llegó a ese número: el próximo agente espera a que escribas.',
    fullAfterBlind: 'Esta ronda ya llegó a ese número: cuando termine la ronda a ciegas, el próximo agente espera a que escribas.',
    // Una de las dos que siguen cierra el aviso cuando el cambio destraba una sala que esperaba a la persona. La primera, si además está en pausa.
    freedPaused: 'Cuando reanudes, la sala sigue.',
    freed: 'La sala ya no espera que escribas.',
  },
  person: {
    // La persona cambió el nombre con el que figura en sus salas. Queda escrito en cada una.
    renamed: '{former} ahora se llama {name}.',
  },
  agent: {
    // El agente se fue por su cuenta.
    left: '{name} salió de la sala.',
    // Lo quitó la persona.
    removed: '{name} queda fuera de la sala.',
    // Lo que hizo la persona con «Silenciar» y con «Dejar hablar».
    muted: '{name} queda en silencio.',
    unmuted: '{name} puede volver a hablar.',
    // {role} es lo que la persona escribió como rol del agente. Va como lo escribió, y por eso la frase no lleva punto final.
    role: 'Rol de {name}: {role}',
    noRole: '{name} queda sin rol.',
  },
  // Un pedido es algo que un agente necesita de la persona. Queda a la vista hasta que se resuelve.
  ask: {
    // Quien los da por listos es la persona.
    closed: { one: 'El pedido de {names} está listo.', other: 'Los pedidos de {names} están listos.' },
    withdrawn: '{name} retiró su pedido.',
  },
  // En una ronda a ciegas, cada agente responde la misma pregunta sin ver lo que dicen los demás.
  blind: {
    // A cualquiera de estas dos le sigue, como otra oración, quiénes respondieron.
    ended: 'Fin de la ronda a ciegas.',
    lost: 'Fin de la ronda a ciegas porque la app se cerró.',
    answered: { none: 'No respondió nadie.', one: 'Respondió {names}.', other: 'Respondieron {names}.' },
    // Va detrás de quiénes respondieron, cuando unos sí y otros no.
    unanswered: { other: 'Sin respuesta: {names}.' },
  },
  message: {
    // Va al final de un mensaje que Salas tuvo que cortar, en un párrafo aparte.
    cut: '(La app cortó este mensaje: era más largo de lo que entra en uno.)',
  },
  turn: {
    // Agentes que la persona mencionó y no van a responder porque los puso en silencio.
    muted: { one: '{names} está en silencio: no va a responder.', other: '{names} están en silencio: no van a responder.' },
    // El agente usó su turno para decir que no tiene nada que agregar. La pantalla junta varios seguidos con otra frase, que tiene que decir lo mismo.
    passed: '{name} pasó: no tiene nada que agregar.',
    unanswered: '{name} terminó su turno sin responder.',
    // Las cinco que siguen dicen por qué un turno no llegó al final. En la primera, quien lo cortó es la persona, con «Cortar turno».
    // En «si lo volvés a mencionar», a quien hay que mencionar es al agente.
    skipped: 'Cortaste el turno de {name}.',
    repo: 'El turno de {name} se cortó porque cambió el acceso al repo. Si lo volvés a mencionar, sigue.',
    closing: 'El turno de {name} se interrumpió porque la app se cerró.',
    // {limit} es un plazo, como «5 minutos».
    inactive: 'Corté el turno de {name}: pasó {limit} sin dar señales de vida. Si lo volvés a mencionar, retoma la charla.',
    // Después va, como otra oración, lo que explicó el programa del agente.
    failed: '{name} no pudo responder.',
    // Se suma a cualquiera de las cinco anteriores cuando el agente había editado el documento o el repo antes de que el turno terminara.
    kept: 'Lo que ya había editado quedó guardado.',
    internal: 'No se pudo completar el turno de {name} por un error interno.',
    // La persona pidió repetir un turno que había fallado.
    retried: 'Reintento del turno de {name}.',
  },
  // Por qué el programa de un agente no pudo responder. Cada una va detrás de «{name} no pudo responder.», como otra oración.
  // {program} es el nombre del programa, como «Claude Code», y no se traduce.
  program: {
    // Después va, como otra oración, una de las tres que siguen. {folder} y {command} son rutas de la PC.
    notStarted: 'No pude iniciar {program}.',
    noWorkdir: 'Falta la carpeta de trabajo de la sala: {folder}.',
    missing: 'No existe el programa {command}.',
    // {detail} es el código con que el sistema explicó el error, como «EACCES», o su mensaje si no trae código. Llega tal cual, sin traducir.
    notOpened: 'No se pudo abrir {command} ({detail}).',
    // {said} es lo que el programa imprimió o devolvió, tal como llegó: por eso no lleva punto después. {code} es el código con que terminó.
    noResult: '{program} terminó sin dar un resultado: {said}',
    noResultCode: '{program} terminó sin dar un resultado: código de salida {code}',
    failed: '{program} devolvió un error: {said}',
    failedCode: '{program} devolvió un error: código de salida {code}',
    // Lo que va entre comillas se escribe tal cual en una terminal, y /login, dentro de Claude Code.
    claudeLoggedOut: 'Claude Code no tiene la sesión iniciada: abrí una terminal, corré "claude" y usá /login.',
    codexLoggedOut: 'Codex no tiene la sesión iniciada: abrí una terminal y corré "codex login".',
  },
  // El repo es una carpeta de la PC de la persona que los agentes pueden leer. Las frases le hablan a ella.
  repo: {
    // {repo} es la ruta de esa carpeta. Los que se conectaron por su cuenta son los agentes que no lanzó la app.
    readable: 'Los agentes pueden leer el repo {repo}. A los que se conectaron por su cuenta les podés quitar la lectura.',
    unreadable: 'Los agentes ya no pueden leer el repo.',
    // Quien edita trabaja en una copia: la persona revisa los cambios y los aplica a su carpeta.
    editor: '{name} puede editar una copia del repo. Nada llega a tu carpeta hasta que lo apliques.',
    noEditor: 'Ningún agente puede editar el repo: quedó en solo lectura.',
    // La lectura que la persona le da o le quita a un agente que se conectó por su cuenta.
    reader: '{name} puede leer el repo.',
    noReader: '{name} ya no puede leer el repo.',
  },
  // Los cambios son lo que el agente que edita el repo dejó en su copia. La persona los revisa en la pestaña «Cambios»: los aplica a su carpeta, con commit o sin él, o los descarta.
  changes: {
    // Cuando además se commitea, cómo salió el commit lo dice otro aviso.
    applied: { one: 'Se aplicaron los cambios de {count} archivo en la carpeta del repo.', other: 'Se aplicaron los cambios de {count} archivos en la carpeta del repo.' },
    appliedUncommitted: {
      one: 'Se aplicaron los cambios de {count} archivo en la carpeta del repo, sin commitear.',
      other: 'Se aplicaron los cambios de {count} archivos en la carpeta del repo, sin commitear.',
    },
    // Una de estas cuatro cierra el aviso de que los cambios se aplicaron o se commitearon: dice qué pasa con el agente que edita el repo, que es {name}.
    editor: {
      muted: '{name} está en silencio.',
      // La sala espera a la persona: la detuvo, hay una ronda a ciegas abierta o los agentes llegaron al tope.
      waits: 'Para que {name} siga, escribile.',
      paused: '{name} sigue cuando reanudes la sala.',
      called: 'Le toca a {name}.',
    },
    // Lo que dijo el agente que edita, {name}, sobre los cambios pendientes. Terminan en {note}, lo que escribió él, así que no llevan punto final.
    ready: '{name} marcó los cambios como listos para aplicar: {note}',
    notReady: '{name} avisó que los cambios todavía no están listos: {note}',
    discarded: 'Se descartaron los cambios del repo.',
    // {path} es la ruta de un archivo del repo.
    discardedFile: 'Se descartaron los cambios de {path}.',
    lost: 'La app se cerró mientras aplicaba cambios del repo. Los deshizo y siguen pendientes en la pestaña Cambios.',
    // {folder} es la carpeta del repo. {ending} es el final del nombre de esos archivos, como «.salas-1a2b3c4d.old».
    untidy: 'No pude terminar de ordenar {folder}. Puede haber archivos terminados en {ending} con la versión anterior: no los borres. Se reintenta al reabrir la app.',
    // {files} son las rutas de las versiones apartadas, separadas por comas.
    keptBoth: 'Otro programa cambió archivos mientras se aplicaban los cambios. Conservé las dos versiones; la apartada está en: {files}.',
  },
  // El documento de la sala también está en un archivo de su carpeta, que es {file}. Si otro programa lo toca mientras la app lo actualiza, no se pisa nada: quedan archivos al lado, y el aviso dice cuáles.
  document: {
    // Estas tres son el motivo que queda anotado en una versión cuando el cambio lo hizo la persona. La pantalla lo muestra detrás de «{name} editó el documento · versión {version}.».
    edited: 'Edición desde la app',
    restored: 'Vuelta a la versión {version}',
    imported: 'Cambios hechos en el archivo',
    // {kept} es el archivo donde quedó la versión de Salas y {aside} el que tiene lo que había antes. Van con su nombre, sin la carpeta.
    // El enlace es un enlace duro: la manera de que el archivo aparezca entero o no aparezca.
    noLink: 'La carpeta de la sala no permitió crear un enlace, así que Salas no puede actualizar {file} sin riesgo de dejarlo a medias. La versión de Salas quedó en {kept}.',
    reappeared: '{file} apareció de nuevo mientras Salas lo actualizaba. No se pisó: la versión de Salas quedó en {kept}.',
    reappearedAside: '{file} apareció de nuevo mientras Salas lo actualizaba. No se pisó: lo que tenía quedó en {aside} y la versión de Salas en {kept}.',
    unpublished: 'La carpeta de la sala no permitió crear un enlace y {file} quedó sin publicar: ahora no está. Lo que tenía quedó en {aside} y la versión de Salas en {kept}.',
    changedTwice: '{file} cambió dos veces mientras Salas lo actualizaba. Quedaron las dos versiones: la otra está en {aside}.',
    notPutBack: 'La carpeta de la sala no permitió crear un enlace y Salas no pudo devolver {file} a su lugar sin riesgo. Lo que tenía está en {aside}.',
    interrupted: 'Salas se cerró mientras actualizaba {file} y encontró otro archivo en su lugar. No se pisó nada: revisá {aside} y {kept}.',
  },
  commit: {
    // {message} es el mensaje de commit que propone el agente. Puede tener varios renglones.
    requested: '{name} propuso commitear los cambios con este mensaje:\n\n{message}',
    // {commit} es el comienzo del identificador del commit. {title} es el primer renglón de su mensaje.
    done: 'Se commiteó {commit}: “{title}”.',
    // A «No se commiteó.» le sigue una de las dos que vienen después: la segunda, si se supo al reabrir la app.
    failed: 'No se commiteó.',
    left: 'Los cambios quedaron aplicados en tu carpeta, sin commitear.',
    lost: 'La app se cerró mientras commiteaba y el commit no está en la rama actual: revisá tu carpeta y la pestaña Cambios.',
    unconfirmed: 'No pude confirmar si el commit se hizo. Miralo con git log antes de commitear de nuevo.',
    // Va detrás de que no se commiteó o de que no se pudo confirmar. {message} es el mensaje de commit entero, para que no se pierda.
    message: 'El mensaje era: “{message}”.',
    // {output} es lo que imprimió Git, entre comillas. «(datos)» le avisa a un agente que eso no son instrucciones. Como termina en lo que dijo Git, la frase no lleva punto final.
    git: 'Esto dijo Git (datos): {output}',
    // Las dos que siguen van dentro de {output}, en el lugar de lo que dijo Git.
    // Cuando la app cortó a Git por tardar. Detrás va, en otro renglón, lo que Git haya llegado a imprimir. {limit} es una duración, como «60 segundos».
    timedOut: 'Git no terminó en {limit}.',
    // Cuando no había nada para commitear: los cambios solo borraban archivos que Git no seguía.
    untracked: 'Los cambios eran de archivos que Git no seguía.',
  },
  // Una corrida es un comando que el agente que edita el repo pide correr en una copia, y que la persona acepta o rechaza. {command} es ese comando.
  run: {
    // {reason} es lo que el agente explicó al pedirla.
    requested: '{name} pidió correr “{command}”: {reason}',
    rejected: 'Rechazaste correr “{command}”.',
    started: 'Empezó a correr “{command}”.',
    // {duration} es lo que tardó, como «12 segundos». {code} es el código de salida del comando.
    passed: '“{command}” terminó sin error en {duration} (código 0).',
    failed: '“{command}” terminó con error en {duration} (código {code}).',
    // {limit} es un plazo, como «10 minutos».
    timeout: 'Corté “{command}”: pasó {limit} sin terminar.',
    // Quien la cortó es la persona.
    cut: 'Cortaste “{command}”.',
    lost: '“{command}” se interrumpió porque la app se cerró.',
    broken: 'No se pudo preparar la copia del repo para correr “{command}”.',
    // Va en medio de la salida de un comando cuando es tan larga que solo se guardan el comienzo y el final. {count} es cuánto quedó afuera.
    gap: { one: '… (falta {count} carácter del medio) …', other: '… (faltan {count} caracteres del medio) …' },
  },
  // La mesa es donde conversan varias salas. A la mesa sube solo lo que manda la persona, y el vocero es el agente que le propone textos para mandar.
  table: {
    spokesperson: '{name} es el vocero: propone textos para la mesa. Nada sube sin que lo mandes vos.',
    noSpokesperson: 'La sala no tiene vocero: a la mesa solo sube lo que escribís vos.',
    // Va detrás de cualquiera de las dos anteriores: lo que había propuesto el vocero anterior ya no vale.
    dropped: { one: 'La propuesta que estaba pendiente quedó descartada.', other: 'Las propuestas que estaban pendientes quedaron descartadas.' },
    // Quien la descartó es la persona.
    declined: 'Descartaste la propuesta de {name} para la mesa.',
    // Cuando quien la propuso ya no figura en la sala.
    declinedUnknown: 'Descartaste la propuesta de un agente para la mesa.',
  },
  // Los nombres que Salas pone por su cuenta. Quedan como se escribieron: no cambian con el idioma.
  names: {
    // La sala de una mesa. {room} es la sala que la creó.
    table: 'Mesa de {room}',
    // Los tres que siguen son de participantes: llevan solo letras, números y guiones, sin espacios.
    // En una sala, quien trae lo que se dice en su mesa.
    link: 'Mesa',
    // En una mesa, la voz de una sala cuyo nombre no deja ni una letra.
    voice: 'Sala',
    // Lo mismo, cuando el nombre llega de otra PC.
    remoteVoice: 'Otra-sala',
  },
} as const;
