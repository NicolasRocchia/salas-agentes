// Lo que Salas deja escrito en el registro de una sala: lo lee la persona en la charla y lo leen los agentes. Se escribe una sola vez y no se rehace.
// Cada frase es una oración entera. Cuando un aviso lleva más de una, van una detrás de otra.
export const record = {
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
} as const;
