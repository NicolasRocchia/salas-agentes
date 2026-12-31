// Lo que Salas deja escrito en el registro de una sala: lo lee la persona en la charla y lo leen los agentes. Se escribe una sola vez y no se rehace.
// Cada frase es una oración entera, o más de una cuando siempre van juntas. Cuando un aviso lleva más de una frase, van una detrás de otra.
export const record = {
  room: {
    renamed: 'La sala «{former}» ahora se llama «{name}».',
    // Las tres que siguen dicen lo que hizo la persona con «Pausar», «Reanudar» y «Detener».
    paused: 'Sala en pausa.',
    resumed: 'Fin de la pausa.',
    stopped: 'Sala detenida.',
    // El tope es cuántos mensajes pueden mandar los agentes en una ronda antes de que la sala espere a la persona. {max} es ese número.
    limit: 'Los agentes llegaron al tope de la ronda: {max}.',
  },
  // Lo que cambió la persona en las reglas de la sala. Las frases le hablan a ella. Un aviso lleva, una detrás de otra, las de todo lo que cambió.
  rules: {
    // Quiénes responden cuando escribe la persona.
    everyone: 'Cada mensaje tuyo convoca a todos por turnos, aunque menciones a alguien.',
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
  commit: {
    // {message} es el mensaje de commit que propone el agente. Puede tener varios renglones.
    requested: '{name} propuso commitear los cambios con este mensaje:\n\n{message}',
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
} as const;
