import { errors } from './errors/es.ts';
import { forAgents } from './forAgents/es.ts';
import { record } from './record/es.ts';

export const es = {
  status: {
    next: { one: 'Sigue {names}.', other: 'Siguen {names}.' },
    writeToContinue: 'Escribí algo para que los agentes sigan.',
    roundFull: { one: 'Ronda llena: va {count} de {max} mensajes.', other: 'Ronda llena: van {count} de {max} mensajes.' },
    newRoundHint: 'Si escribís algo, empieza otra ronda.',
    blind: 'Ronda a ciegas.',
    blindAnswered: { one: 'Ya respondió {names}.', other: 'Ya respondieron {names}.' },
    blindMissing: { other: 'Ronda a ciegas: falta la respuesta de {names}. Reintentá el turno, o escribí algo para cerrarla.' },
    pauseAfterTurn: 'La pausa empieza cuando termine este turno.',
    pausedFull: 'En pausa, con la ronda llena. Para que los agentes sigan, reanudá la sala y después escribí algo, o subí o quitá el tope.',
    pausedStopped: 'En pausa. Para que los agentes sigan, reanudá la sala y después escribí algo.',
    paused: 'En pausa. Podés escribir: los agentes responden cuando la reanudes.',
    count: { one: 'Va {count} de {max} mensajes.', other: 'Van {count} de {max} mensajes.' },
    countUnlimited: { one: 'Va {count} mensaje, sin tope.', other: 'Van {count} mensajes, sin tope.' },
    thinking: '{name} está pensando',
    runningCommand: 'Corriendo un comando',
    running: 'Corriendo {command}, {elapsed}.',
    // Sigue al nombre del agente, que encabeza el bloque.
    thinkingFor: 'está pensando, {elapsed}.',
    // {step} es una de las frases de steps.
    lastStep: 'Lo último: {step}.',
    cut: 'Cortar',
    cutTurn: 'Cortar turno',
    resume: 'Reanudar',
    resumeTitle: 'Quita la pausa',
    removeCap: 'Quitar el tope',
    removeCapTitle: 'Deja la sala sin tope: los agentes siguen hasta que pauses o detengas. Se vuelve a poner en Ajustes.',
    more: 'Seguir {count} más',
    moreTitle: 'Sube el tope de esta sala de {from} a {to} mensajes por ronda. Queda así para las próximas: se cambia en Ajustes.',
    moreTitleOver:
      'Sube el tope de esta sala de {from} a {to} mensajes por ronda, porque ya van {sent}. Queda así para las próximas: se cambia en Ajustes.',
  },
  // En pasado: la herramienta ya terminó, y lo que el agente hace ahora es pensar con eso.
  steps: {
    send: 'publicó su respuesta',
    pass: 'pasó',
    mesaPropose: 'propuso un texto para la mesa',
    askDone: 'cerró un pedido',
    read: 'releyó la charla',
    attachmentGet: 'miró una imagen',
    docRead: 'leyó el documento',
    docReadSection: 'leyó del documento la sección {target}',
    docPatch: 'editó el documento',
    docPatchSection: 'editó en el documento la sección {target}',
    repoList: 'listó los archivos del repo',
    repoListFolder: 'listó {target}',
    repoSearch: 'buscó en el repo {target}',
    repoSearchQuery: '«{query}»',
    repoRead: 'leyó {target}',
    repoChanges: 'revisó los cambios pendientes',
    repoChangesOf: 'revisó los cambios de {target}',
    repoRunResult: 'leyó el resultado de un comando',
    repoRun: 'pidió correr un comando',
    repoCommit: 'propuso un commit',
    repoReady: 'avisó si los cambios están listos',
    repoEdit: 'editó {target}',
    repoCreate: 'creó {target}',
    repoDelete: 'borró {target}',
  },
  problems: {
    status: 'El servidor respondió {status}.',
    textKept: '{problem} Tu texto sigue acá.',
    unanswered: 'No hubo respuesta de Salas. Probá de nuevo.',
    changeUnanswered: 'No hubo respuesta de Salas. Revisá si se hizo antes de repetirlo.',
    // Después de decir qué no se pudo leer: «No se pudo leer la salida. Salas no contestó.» Le sigue el botón de retry.
    noAnswer: 'Salas no contestó.',
    retry: 'Volver a intentar',
  },
  welcome: {
    unconfirmed: 'No pude confirmar que la sala se creó. Reintentá.',
    title: 'Te damos la bienvenida a Salas',
    intro: 'En una sala conversás con uno o más agentes de IA, que también conversan entre ellos. Vos decidís quién habla y cuándo frenar.',
    agentStep: '1. Tené listo un agente',
    roomStep: '2. Creá tu primera sala',
    // Un ejemplo de cómo se trabaja, en cuatro pasos. {agent} es un agente y {turn}, «Te toca».
    story: {
      you: 'Vos pedís algo',
      does: '{agent} lo hace en una copia',
      reviews: '{agent} lo revisa',
      decide: '{turn} decidir si se aplica',
    },
    creating: 'Creando la sala…',
    retry: 'Reintentar',
    tryNow: 'Probar ahora',
    tryNowWith: 'Probar ahora con {agent}',
    createEmpty: 'Crear una sala vacía',
    // {tryNow} es el nombre del botón: lo de tryNow.
    tryNowHelp: '«{tryNow}» crea la sala con {agent} adentro y te deja escrito el primer mensaje, sin enviarlo. Cada respuesta gasta uso de tu cuenta.',
    noAgentHelp: 'Cuando haya un agente listo vas a poder probar con un clic. Mientras tanto podés crear una sala vacía y sumar el agente después.',
    // Lo que la app deja escrito por la persona: el nombre que le propone a su primera sala y el mensaje con que saluda al agente, que es {agent}.
    firstRoom: 'Primera sala',
    greeting: '@{agent} presentate y contame qué podés hacer en esta sala.',
  },
  agentSetup: {
    intro: 'Los agentes son programas que instalás aparte y usan tu propia cuenta. Con uno alcanza.',
    checkFailed: 'No pude comprobar qué tenés instalado. Probá de nuevo.',
    checking: 'Comprobando…',
    checkAgain: 'Volver a comprobar',
    state: {
      missing: 'No lo encontré',
      outdated: 'Versión vieja',
      broken: 'No responde',
      loggedOut: 'Falta iniciar sesión',
      ready: 'Listo · versión {version}',
      installed: 'Instalado',
    },
    // En las tres que siguen, {login} es lo de login de ese programa.
    sessionUnknown: 'Versión {version}. No pude confirmar si tiene la sesión iniciada. Si al responder falla, {login}.',
    logIn: 'Para iniciar sesión, {login}. Después volvé a comprobar.',
    // {guide} es el enlace, que dice lo de guide.
    afterInstall: 'Cuando termine, {login}. Después volvé a comprobar. {guide}',
    guide: 'Guía oficial de instalación',
    install: 'Para instalarlo, abrí PowerShell desde el menú Inicio, pegá esto y apretá Enter:',
    installMac: 'Para instalarlo, abrí la app Terminal, pegá esto y apretá Enter:',
    // Debajo de logIn. Claude Code o Codex pueden venir dentro de su app: Salas los encuentra y la Terminal no.
    installMacCommand: 'Si la Terminal no encuentra ese comando, instalalo primero con esto:',
    copyCommand: 'Copiar comando',
    withNode: 'Si ya tenés Node: {command}',
    // De cada programa. login completa una frase: va en minúscula y sin punto.
    programs: {
      'claude-code': {
        account: 'Usa tu cuenta de Claude. Hace falta un plan pago o una cuenta de Console con crédito: el plan gratuito no lo incluye.',
        login: 'abrí una terminal, corré "claude" y usá /login',
      },
      codex: {
        account: 'Usa tu cuenta de ChatGPT, con un plan que incluya Codex, o una clave de API de OpenAI.',
        login: 'abrí una terminal y corré "codex login"',
      },
    },
  },
  copy: {
    done: 'Copiado',
    failed: 'No se pudo copiar',
  },
  keys: {
    enter: 'Enter',
    shift: 'Shift',
    ctrl: 'Ctrl',
    alt: 'Alt',
    escape: 'Esc',
  },
  composer: {
    oneImageTooLarge: 'Una imagen pasa de 5 MB.',
    uploadFailed: 'No se pudo subir la imagen.',
    // Salas no contestó, y el mensaje pudo haberse guardado igual. Le siguen los botones resend y discard, que vacía el campo.
    unconfirmed: 'Envío sin confirmar: puede que haya llegado. Si lo reintentás, no se duplica.',
    resend: 'Reintentar',
    discard: 'Descartar',
    messageFull: 'No entra: el mensaje ya tiene el largo máximo.',
    label: 'Tu mensaje',
    placeholder: 'Escribí a la sala…',
    send: 'Enviar',
    sendTitle: 'Enter envía. Shift+Enter agrega una línea.',
    waitUploads: 'Esperá a que terminen de subir las imágenes',
    // Cada hueco es una tecla de keys.
    sendKeys: '{enter} envía',
    lineKeys: '{shift} {enter} agrega una línea',
    images: 'Imágenes para enviar',
    imageUploading: 'Subiendo imagen',
    imageReady: 'Imagen para enviar',
    removeImage: 'Quitar imagen',
    attach: 'Imagen',
    attachTitle: 'Adjuntar imágenes PNG, JPEG, WEBP o GIF, hasta {count} de 5 MB. También podés pegarlas o arrastrarlas.',
    blind: 'A ciegas',
    blindHelp: 'Responden sin ver lo que contestan los demás: los que menciones o, si no mencionás a nadie, todos.',
    blindOn: 'A ciegas: responden sin ver lo que contestan los demás.',
    // {reason} es una de las frases de blindReasons.
    blindOff: 'A ciegas no está disponible: {reason}.',
    // {help} es blindHelp.
    blindHelpOff: '{help} No está disponible: {reason}.',
    blindReasons: {
      turnsLeft: 'hay turnos sin terminar',
      turn: 'hay un turno en curso',
      run: 'hay un comando en curso',
      fewUnmuted: 'hacen falta 2 agentes de la app sin silenciar',
    },
    agents: 'Agentes',
    muted: 'en silencio',
    // {agents} son los botones con los nombres, uno por agente.
    call: 'Darle la palabra a {agents}',
    calling: 'Le das la palabra a {agents}',
    // Para poco lugar: si no entran todos, el último de {names} es la frase de moreNames.
    callingNames: { other: 'Le das la palabra a {names}' },
    moreNames: { other: '{count} más' },
    mention: 'Mencionar a {name}',
    mentionCalling: 'Mencionar a {name}, le das la palabra',
    chipMuted: '{name} está en silencio',
    chipBlindAppOnly: 'A ciegas responden solo los agentes de la app',
    chipBlindAll: 'A ciegas responden todos los agentes de la app',
    chipAll: 'Responden todos. Tocá el nombre o escribí {mention} para que responda solo {name}',
    // En una sala donde responden todos, sobre el nombre de alguien que ya está mencionado.
    chipNamed: 'Responden solo los que mencionás. Si no mencionás a nadie, responden todos',
    chipCalling: 'Ya le das la palabra. Para quitarla, borrá su @',
    chipCall: 'Darle la palabra a {name}. También podés escribir {mention}',
    nobody: 'Así no responde nadie. Tocá un nombre para darle la palabra.',
    nobodyOneMuted: 'Así no responde nadie: {name} está en silencio.',
    nobodyAllMuted: 'Así no responde nadie: los agentes están en silencio.',
    notListening: {
      one: '{names} no está escuchando. Si no contesta, pedile en su chat que vuelva a leer la sala.',
      other: '{names} no están escuchando. Si no contestan, pediles en sus chats que vuelvan a leer la sala.',
    },
    // Lo que la app deja escrito en el campo cuando la persona pide un ajuste para un archivo. {file} es su ruta, con los dos puntos que le siguen.
    inFile: 'En {file}',
    // Lo mismo, cuando el mensaje todavía no nombra al agente que edita, que es {name}.
    inFileFor: '@{name}, en {file}',
  },
  // El renglón que queda en lugar del campo de mensaje mientras se busca en una ventana baja: «Borrador · 1 imagen», que empieza con lo de chat.tabDraft.
  foldedComposer: {
    images: { one: '{count} imagen', other: '{count} imágenes' },
    // {escape} es la tecla.
    back: '{escape} vuelve a escribir',
  },
  actions: {
    save: 'Guardar',
    cancel: 'Cancelar',
    close: 'Cerrar',
    create: 'Crear',
  },
  rooms: {
    title: 'Salas',
    new: 'Nueva',
    newRoom: 'Nueva sala',
    name: 'Nombre de la sala',
    createFailed: 'No se pudo crear la sala. Probá de nuevo.',
    // {shortcut} es un atajo de teclado, como Ctrl+J.
    showInbox: 'Muestra lo que te espera en todas las salas. {shortcut}',
    inbox: { none: 'Nada te espera', one: 'Te toca en {count} sala', other: 'Te toca en {count} salas' },
    // Lo que escribió la persona para pedidos que se cerraron antes de mandarlo. Aparece cuando no espera nada más.
    unsentReplies: { one: '{count} respuesta sin enviar', other: '{count} respuestas sin enviar' },
    yourName: 'Tu nombre: {name}',
    yourNameHelp: 'Tu nombre en las salas. Los agentes te mencionan con @ y este nombre.',
    renameYou: 'Cambiar tu nombre',
    poweredBy: 'Powered by {company}',
    state: {
      running: 'En curso',
      paused: 'En pausa',
      limit: 'En el tope',
      stopped: 'Detenida',
    },
    // {summary} junta con « · » las frases de yourTurn.counts que correspondan.
    yourTurn: 'Te toca a vos: {summary}',
    unread: { mention: 'Te escribieron', new: 'Nuevo' },
    // Después del nombre de una sala donde quedó algo sin mandar: «Tienda · Borrador».
    draft: 'Borrador',
    options: 'Opciones',
    optionsOf: 'Opciones de {name}',
    rename: 'Cambiar nombre',
    archive: 'Archivar',
    archiveHelp: 'Detiene la sala y la saca de la lista. No borra nada.',
    // Reemplaza a «Archivar» al tocarlo si hay un turno o un comando en curso: hace falta otro clic.
    confirmArchive: 'Cortar lo que está en curso y archivar',
    restore: 'Restaurar',
    // El botón que muestra las salas archivadas, al final de la lista.
    archived: 'Archivadas ({count})',
  },
  // La pantalla que se ve cuando hay salas pero están todas archivadas.
  allArchived: {
    title: 'No tenés salas abiertas',
    help: {
      one: 'Tu única sala está archivada. Restaurala para seguir donde estaba, o creá otra.',
      other: 'Tus {count} salas están archivadas. Restaurá una para seguir donde estaba, o creá otra.',
    },
    show: 'Ver archivadas',
    create: 'Crear otra sala',
  },
  goToRoom: {
    title: 'Ir a una sala',
    // En un menú: los puntos avisan que abre una ventana.
    open: 'Ir a una sala…',
    search: 'Buscar por nombre',
    thisRoom: '(esta sala)',
    found: { none: 'No hay salas con ese nombre', one: '{count} sala', other: '{count} salas' },
  },
  update: {
    // {download} es el enlace, que dice lo de download.
    available: 'Hay una versión nueva: {version}. {download}',
    download: 'Descargar',
    help: 'Se abre en tu navegador. Para instalarla vas a tener que cerrar Salas. Tus salas se conservan.',
  },
  yourTurn: {
    title: 'Te toca a vos',
    open: 'Ver',
    // En lugar del nombre de un agente que ya no está en la sala.
    someAgent: 'Un agente',
    counts: {
      permits: { one: '{count}\u00a0permiso', other: '{count}\u00a0permisos' },
      asks: { one: '{count}\u00a0pedido', other: '{count}\u00a0pedidos' },
      raises: { one: '{count}\u00a0propuesta', other: '{count}\u00a0propuestas' },
      files: { one: '{count}\u00a0archivo', other: '{count}\u00a0archivos' },
    },
    files: { one: '{count} archivo para aplicar', other: '{count} archivos para aplicar' },
    // Cuando el agente que edita los marcó como listos.
    filesReady: { one: 'Listo para aplicar: {count}\u00a0archivo', other: 'Listos para aplicar: {count}\u00a0archivos' },
    run: '{name} pide permiso para correr un comando',
    ask: '{name} te pide: {text}',
    asks: { other: '{count} pedidos: {names}' },
    raise: '{name} propone mandar a la mesa',
    raises: { other: '{count} propuestas para la mesa' },
    filesWaiting: 'hay archivos para aplicar',
    filesReadyWaiting: 'hay archivos listos para aplicar',
    // {summary} junta con «. » lo que te espera: run, ask o asks, raise o raises y filesWaiting o filesReadyWaiting.
    announce: 'Te toca a vos: {summary}',
  },
  // Lo que dijo el agente que edita el repo, {name}, sobre los cambios sin aplicar. La forma depende de cuántos archivos son. {ago} es una de las frases de agents.ago.
  changesMark: {
    ready: { one: '{name} lo marcó como listo {ago}.', other: '{name} los marcó como listos {ago}.' },
    preparing: { one: '{name} avisa que todavía no está listo.', other: '{name} avisa que todavía no están listos.' },
    // Avisó que no estaban listos y hace rato que no los toca. {ago} es cuándo fue lo último que hizo con ellos.
    stalled: {
      one: '{name} avisó que todavía no está listo. Última novedad: {ago}.',
      other: '{name} avisó que todavía no están listos. Última novedad: {ago}.',
    },
    // Los había marcado como listos y después se editó o se descartó algo.
    changed: { one: 'Cambió después de marcarlo como listo.', other: 'Cambiaron después de marcarlos como listos.' },
  },
  // «Te toca», la vista con lo pendiente de todas las salas: lo que espera una respuesta de la persona. {name} es el agente que lo pidió o lo propuso.
  inbox: {
    title: 'Te toca',
    // Cuántas cosas esperan, seguidas de inRooms: «3 pendientes en 2 salas».
    count: { one: '{count} pendiente', other: '{count} pendientes' },
    inRooms: { one: 'en {count} sala', other: 'en {count} salas' },
    empty: 'Nada te espera. Acá aparecen los comandos para aprobar, los pedidos y las propuestas de los agentes, y los archivos para aplicar, de todas las salas.',
    backToRoom: 'Volver a la charla',
    seeChat: 'Ver la charla',
    seeChatOf: 'Ver la charla de {room}',
    // El pedido que escribió el agente, en el título de la tarjeta.
    ask: '{name} te pide: {text}',
    seeMessage: 'Ver el mensaje',
    answer: 'Responder',
    answerTo: 'Responder a {name}',
    yourAnswer: 'Tu respuesta a {name}',
    // Manda el mensaje y además cierra el pedido.
    answerAndClose: 'Responder y cerrar',
    // Cierra el pedido sin escribir nada: ya está atendido.
    done: 'Listo',
    doneOf: 'Listo, el pedido de {name}',
    doneWithoutAnswer: 'Listo, sin responder',
    // Después de mandar la respuesta, si no se pudo cerrar el pedido.
    sentNotClosed: 'Tu respuesta salió, pero el pedido sigue abierto.',
    closeAsk: 'Cerrar el pedido',
    paused: 'La sala está en pausa: {name} la va a leer cuando la reanudes.',
    duringBlind: 'Hay una ronda a ciegas en curso: {name} la va a leer cuando termine.',
    closesBlind: 'Hay una ronda a ciegas abierta: tu respuesta la cierra.',
    // Un pedido que se cerró mientras la persona escribía la respuesta.
    unsentTo: 'El pedido ya se cerró y esta respuesta no se envió:',
    // Copia la respuesta que no se envió.
    copyAnswer: 'Copiar',
    discardAnswer: 'Descartar',
    raiseOf: '{name} propone mandar a la mesa',
    // Lo que se acaba de resolver, en la lista.
    solved: {
      ran: 'Aceptaste el comando de {name}.',
      rejected: 'Rechazaste el comando de {name}.',
      answered: 'Le respondiste a {name}.',
      closed: 'Cerraste el pedido de {name}.',
      raised: 'Mandaste a la mesa la propuesta de {name}.',
      declined: 'Descartaste la propuesta de {name}.',
      applied: 'Aplicaste los cambios a tu carpeta.',
      discarded: 'Descartaste los cambios.',
    },
    // Un clic sobre un botón que acaba de aparecer o de correrse no cuenta: pudo ir a otro.
    ignored: 'No se tomó el clic: esto recién apareció o cambió. Fijate y volvé a tocar.',
  },
  // La tarjeta con los cambios que esperan a la persona, en la charla y en «Te toca».
  changeCard: {
    hide: 'Ocultar',
    show: 'Ver el cambio',
    review: 'Revisar',
    more: { one: 'y {count} archivo más', other: 'y {count} archivos más' },
    discard: 'Descartar',
    confirmDiscard: 'Sí, descartar',
    question: '¿Descartar este cambio? No se puede deshacer.',
    keep: 'Volver',
    ask: 'Pedir ajuste',
    // El cambio que estaba a la vista ya no es el último.
    moved: 'El cambio se modificó mientras lo mirabas.',
    update: 'Ver el nuevo',
  },
  // El pedido de un agente para correr un comando en una copia del repo. {name} es el agente.
  runRequest: {
    // {reason} es lo que escribió el agente.
    reason: 'Motivo: {reason}',
    stale: 'Los cambios se modificaron después del pedido. Rechazalo y pedile que lo haga de nuevo.',
    copyOnly: 'Corre en una copia de tu carpeta como está ahora. No hay cambios pendientes.',
    // Debajo va la lista de archivos.
    copyWith: 'Corre en una copia de tu carpeta como está ahora, más estos cambios:',
    // Abre la lista entera, cuando son más de ocho.
    seeAll: { other: 'Ver los {count} archivos' },
    user: 'Corre con tu usuario: puede acceder a tus archivos y a internet.',
    run: 'Correr',
    reject: 'Rechazar',
    seeChanges: 'Ver cambios',
    // Sigue al nombre de un archivo, después de un punto medio. Va en minúscula y sin punto final.
    sensitive: 'puede cambiar lo que se ejecuta: revisalo bien',
  },
  // «Comandos», en la hoja «Cambios»: cómo terminó el último comando y los que se pueden volver a correr. {command} es el comando.
  lastRun: {
    title: 'Comandos',
    try: 'Probar {command}',
    accepted: 'Los últimos comandos que aceptaste. Corren en una copia con los cambios, con tu usuario.',
    result: {
      passed: '{command} terminó sin error.',
      failed: '{command} terminó con error.',
      timeout: '{command} no terminó a tiempo.',
      broken: '{command} no se pudo preparar.',
      cut: '{command} se cortó.',
      lost: '{command} se interrumpió al cerrarse la app.',
    },
    // Lo mismo, cuando los cambios ya no son los que había al correrlo.
    resultBefore: {
      passed: '{command} terminó sin error, con una versión anterior de los cambios.',
      failed: '{command} terminó con error, con una versión anterior de los cambios.',
      timeout: '{command} no terminó a tiempo, con una versión anterior de los cambios.',
      broken: '{command} no se pudo preparar, con una versión anterior de los cambios.',
      cut: '{command} se cortó, con una versión anterior de los cambios.',
      lost: '{command} se interrumpió al cerrarse la app, con una versión anterior de los cambios.',
    },
    seeOutput: 'Ver la salida',
    loading: 'Cargando…',
    outputUnreadable: 'No se pudo leer la salida.',
    noOutput: 'No imprimió nada.',
  },
  frame: {
    // Cada hueco es un atajo de teclado, como Ctrl+B.
    showRooms: 'Mostrar las salas. {toggle} las muestra o las oculta. {goTo} busca una. {next} muestra lo que te espera.',
    // Para quien usa lector de pantalla, siguen al nombre del botón: «Salas, otra sala te necesita».
    elsewhere: {
      needs: ', otra sala te necesita',
      news: ', hay mensajes nuevos en otra sala',
      busy: ', hay actividad en otra sala',
    },
    // Lo que se abre al costado de la charla, de a uno: el botón de la cabecera y el título de la hoja.
    sheets: {
      document: 'Documento',
      changes: 'Cambios',
      settings: 'Ajustes',
      agents: 'Agentes',
    },
    // {shortcut} es un atajo de teclado, como Ctrl+Alt+B.
    closeSheet: 'Cerrar ({shortcut})',
    // Al revisar cambios en una ventana angosta, el grupo de botones que elige entre los archivos y la charla.
    views: 'Qué ver',
    files: 'Archivos',
    chat: 'Charla',
    // Siguen a lo de chat, igual que los de elsewhere.
    chatAlert: {
      pending: ', te toca a vos',
      news: ', hay mensajes nuevos',
    },
    offline: 'Sin conexión con el servidor. Reintentando…',
    connecting: 'Conectando con el servidor…',
  },
  roomHeader: {
    mesa: 'Mesa',
    connect: 'Conectar con otras salas',
    mesaHelp: 'Une esta sala con las de otras personas, en una mesa compartida',
    settingsHelp: 'Repo, reglas y avisos de esta sala',
    pause: 'Pausar',
    pauseHelp: 'Deja terminar el turno y frena lo que sigue',
    stop: 'Detener',
    stopHelp: 'Corta el turno ahora, descarta los que esperaban y frena la sala hasta que escribas',
    more: 'Más acciones',
    search: 'Buscar en la sala',
  },
  // El diálogo «Ajustes de la sala»: después del título van el repo, las reglas, la mesa y los avisos.
  roomSettings: {
    rules: {
      title: 'Reglas',
      responders: 'Quién responde',
      who: {
        mentioned: 'Solo el mencionado',
        all: 'Todos, salvo que mencione a alguien',
      },
      // {max} es un número, como 50.
      limit: 'Máximo de mensajes entre todos los agentes antes de esperarte (1 a {max})',
      // {current} es el máximo que vale ahora.
      limitInvalid: 'Tiene que ser un número entero de 1 a {max}. Sigue en {current}.',
      unlimited: 'Sin tope',
      unlimitedHelp:
        'Los agentes siguen hasta que pauses o detengas, aunque se pasen la palabra en círculo. A los que se conectaron por su cuenta también se les renueva solo el cupo: cuánto pueden leer y editar antes de esperarte.',
    },
    // Solo si la sala está en una mesa. El vocero es el agente que propone textos para la mesa.
    mesa: {
      title: 'Mesa',
      spokesperson: 'Vocero: qué agente propone textos para la mesa',
      noSpokesperson: 'Nadie: solo escribís vos',
      // {send} es el nombre del botón que manda la propuesta.
      spokespersonHelp: 'El vocero propone un texto y te queda en la sala, con el botón «{send}». Nada sube a la mesa sin que lo mandes vos.',
      liftsLimit: 'Responder a la mesa aunque la ronda esté llena',
      liftsLimitHelp:
        'Cada mensaje que baja de la mesa vuelve a abrir lugar para tus agentes. Si no, esperan a que escribas. Otra sala les puede dar la palabra hasta 3 veces antes de tu próximo mensaje.',
    },
  },
  // El repo de la sala, en Ajustes: la carpeta de Git que leen los agentes, quién la edita y qué conectados por su cuenta la leen.
  repo: {
    title: 'Repo',
    sent: 'Lo que los agentes leen se envía al proveedor de cada uno.',
    // Lo mismo, mientras un agente tiene el turno.
    sentCutsTurn: 'Lo que los agentes leen se envía al proveedor de cada uno. Si cambiás algo de acá ahora, se corta el turno en curso.',
    editor: 'Quién puede editar',
    noEditor: 'Nadie: solo lectura',
    editsCopy: 'Edita una copia. Nada llega a tu carpeta hasta que lo apliques. Para correr los tests u otro comando, te pide permiso cada vez.',
    // {name} es el agente que edita, cuando se conectó por su cuenta.
    ownPermissions: '{name} usa los permisos de su propio programa. Si ahí puede escribir en tu carpeta, la app no lo puede frenar.',
    readers: 'Conectados por su cuenta que pueden leerlo',
    pendingFirst: 'Para cambiar el repo, primero aplicá o descartá los cambios pendientes.',
    choose: 'Elegí un repo de Git para que los agentes lo lean. Lo que lean se envía al proveedor de cada uno.',
    path: 'Ruta de la carpeta',
    // Un ejemplo de ruta, dentro del campo vacío.
    pathExample: 'D:\\Proyectos\\mi-repo',
    associate: 'Asociar',
    change: 'Cambiar',
    pick: 'Elegir carpeta',
    remove: 'Quitar',
    // La pregunta antes de usar una carpeta, cuando hay agentes que la van a leer. {folder} es el nombre de la carpeta; {names}, los agentes.
    ask: {
      title: '¿Usar {folder} en esta sala?',
      readers: { other: 'Van a poder leerlo: {names}. Lo que lean se envía al proveedor de cada uno.' },
      // Los que salieron de la sala y lo leerían al volver. La primera va después de la frase de arriba; la segunda, sola.
      absentToo: { other: 'Si vuelven a la sala, también: {names}.' },
      absent: { other: 'Si vuelven a la sala, van a poder leerlo: {names}.' },
      // {name} es el agente que hoy edita el repo.
      stopsEditing: '{name} deja de editar.',
      use: 'Usar este repo',
    },
  },
  // Los avisos de Windows de una sala, en Ajustes. Solo en la app de escritorio.
  alerts: {
    title: 'Avisos de Windows',
    level: 'Cuándo avisarte de esta sala',
    levels: {
      all: 'Si me necesitan o responden',
      needed: 'Solo si me necesitan',
      never: 'Nunca',
    },
    // {needed} y {all} son los nombres de dos de las opciones de arriba.
    help:
      'Salen solo si la ventana de Salas no está al frente. «{needed}» avisa cuando un agente te pide algo o quiere correr un comando. «{all}» suma las respuestas, los errores y el tope de mensajes. Si no ves ninguno, revisá las notificaciones en la configuración de Windows.',
  },
  agents: {
    // En el botón de la cabecera, cuando son más de tres. {names} son sus nombres.
    counted: { other: '{count} agentes: {names}' },
    // Ese mismo botón cuando falta alguno. {missing} es una de las frases de missing.
    countedMissing: { other: '{count} agentes · {missing}' },
    missing: {
      // {span} es una de las frases de span.
      one: '{name}, sin actividad hace {span}',
      // Si no llamó ni una vez desde que se abrió Salas: no se sabe hace cuánto.
      oneSinceOpening: '{name}, sin actividad',
      several: { other: '{count} sin actividad' },
    },
    // Para quien usa lector de pantalla, cuando son hasta tres. De cada uno, {states} lleva el nombre o, si tiene estado, lo de withState.
    label: { other: 'Agentes: {states}' },
    // {state} es una de las frases de chip.
    withState: '{name} ({state})',
    open: 'Ver cómo está cada agente, silenciarlo, cambiarle el rol o quitarlo',
    add: 'Sumar agente',
    list: 'Agentes de la sala',
    // Al lado del nombre, en la cabecera: lo más corto que se pueda.
    chip: {
      thinking: 'pensando',
      muted: 'en silencio',
      next: 'sigue',
      queued: 'en cola',
      permit: 'espera tu permiso',
      edits: 'edita',
      missing: 'sin actividad',
    },
    // De cada agente, en la lista: de dónde viene, si edita el repo y cómo está. Se juntan con «. », por eso van sin punto final.
    guest: 'Invitado de otra sala. Lee todo lo que se escribe acá',
    guestConvenes: 'Invitado de otra sala. Lee todo lo que se escribe acá y puede darles la palabra a tus agentes',
    external: 'Conectado por su cuenta',
    editsRepo: 'Edita el repo',
    state: {
      thinking: 'Pensando',
      muted: 'En silencio',
      first: 'Primero en la cola',
      queued: 'En cola',
      permit: 'Espera tu permiso',
      // De uno que inicia la app, según quién responde en la sala: todos, o solo los mencionados.
      startsOnTurn: 'Se inicia cuando le toca',
      startsOnMention: 'Se inicia cuando lo mencionan',
      // De uno que se conectó por su cuenta. La actividad son sus llamadas a Salas: puede estar trabajando sin llamar.
      listening: 'Escuchando',
      // {ago} es una de las frases de ago.
      activeAgo: 'Activo {ago}',
      // {span} es una de las frases de span.
      missingFor: 'Sin actividad en Salas hace {span}',
      missingSinceOpening: 'Sin actividad desde que se abrió Salas',
    },
    ago: {
      underMinute: 'hace menos de 1 min',
      minutes: { other: 'hace {count} min' },
      hours: { other: 'hace {count} h' },
      days: { one: 'hace {count} día', other: 'hace {count} días' },
    },
    span: {
      minutes: { other: '{count} min' },
      hours: { other: '{count} h' },
      days: { one: '{count} día', other: '{count} días' },
    },
    // El botón que copia comeBackText, en la fila de uno sin actividad.
    comeBack: 'Copiar mensaje para que vuelva',
    comeBackOf: 'Copiar mensaje para que vuelva {name}',
    // Lo que dice el botón un momento después.
    comeBackCopied: 'Copiado. Pegalo en su chat',
    mute: 'Silenciar',
    muteOf: 'Silenciar a {name}',
    unmute: 'Dejar hablar',
    unmuteOf: 'Dejar hablar a {name}',
    role: 'Rol',
    roleOf: 'Rol de {name}',
    remove: 'Quitar',
    removeOf: 'Quitar a {name}',
    removeQuestion: '¿Quitar a {name}?',
    confirmRemove: 'Sí, quitar',
    confirmRemoveOf: 'Sí, quitar a {name}',
    keep: 'Volver',
    // Lo que pasa al quitar a un agente. turn, run y editor van en minúscula: se juntan en una lista, que es {effects}, y la app le pone mayúscula a la primera letra.
    removal: {
      turn: 'se corta su turno',
      run: 'se corta el comando que pidió',
      editor: 'deja de editar el repo',
      effects: { other: '{effects}.' },
      guest: 'No puede volver a entrar con la misma credencial.',
      external: 'Puede volver a entrar: lo que lo frena es silenciarlo.',
      app: 'Si lo volvés a sumar, empieza una conversación nueva.',
    },
  },
  agentRole: {
    help: 'Vale solo en esta sala, desde su próximo turno. No cambia quién responde ni en qué orden.',
    label: 'Qué tiene que hacer. Vacío, queda sin rol.',
    // Los botones que dejan escrito un rol de ejemplo.
    presets: {
      proposes: 'Propone',
      reviews: 'Revisa',
    },
    // El rol que deja escrito cada botón: le habla al agente.
    examples: {
      proposes: 'Proponé soluciones concretas, con sus ventajas y riesgos. La decisión final es de la persona.',
      reviews: 'Revisá lo que proponen los demás: buscá errores, supuestos falsos y casos que falten. Si algo está bien, decilo sin inventar objeciones.',
    },
  },
  // El diálogo «Sumar un agente». {program} es el nombre del programa, como Claude Code; {name}, el nombre con que el agente queda en la sala.
  addAgent: {
    title: 'Sumar un agente',
    intro: 'Sumá una IA para conversar y trabajar en esta sala.',
    newTitle: 'Agregar un agente nuevo',
    newHelp: 'Responde desde Salas cuando le toca. No necesitás mantener otro chat abierto.',
    // A estas dos les sigue el botón de retry.
    programsUnchecked: 'No pude revisar tus programas.',
    optionsUnchecked: 'No pude consultar cómo conectar un chat.',
    retry: 'Volver a intentar',
    asking: 'Consultando…',
    ownWindow: 'Abrir en una ventana aparte',
    existingTitle: '¿Ya tenés un chat abierto que querés traer?',
    // Cómo está cada programa, al lado de su nombre.
    state: {
      checking: 'Comprobando…',
      unchecked: 'Sin comprobar',
      missing: 'Falta instalar',
      broken: 'No funciona',
      loggedOut: 'Falta iniciar sesión',
      ready: '✓ Listo',
      unsure: 'Sesión sin confirmar',
    },
    // {agent} es cómo se llama el agente de ese programa, como Claude; {model}, el modelo elegido.
    willUse: 'Usará {agent} {model}. Se va a llamar {name}.',
    willUseDefault: 'Usará el modelo predeterminado de {program}. Se va a llamar {name}.',
    reused: 'Ya usás a {name} en otra sala. Es el mismo agente: el modelo que elijas acá vale también ahí.',
    unsure: 'No pude confirmar que tengas la sesión iniciada. Podés sumarlo igual; si falla, te aviso qué hacer.',
    add: 'Sumar',
    addAnyway: 'Sumar igual',
    adding: 'Sumando…',
    // Lo que el botón le dice a quien usa un lector de pantalla.
    addProgram: 'Sumar {program}',
    addProgramAnyway: 'Sumar igual {program}',
    change: 'Cambiar nombre o modelo',
    name: 'Nombre',
    // {name} es el botón con el nombre que se propone.
    nameTaken: 'Ese nombre ya está usado. Te propongo {name}',
    model: 'Modelo',
    defaultModel: 'Predeterminado de {program}',
    otherModel: 'Otro…',
    defaultHelp: 'El que {program} elige solo, sin tu configuración personal. Puede ser el que más uso gasta.',
    otherLabel: 'Nombre del modelo, como lo escribís en {program}',
    // Lo que distingue a un modelo de la lista. Va después de su nombre, como dice notedModel: «Haiku, más liviano».
    modelNote: {
      lighter: 'más liviano',
      faster: 'más rápido',
    },
    notedModel: '{model}, {note}',
    missing: 'Falta instalar {program} en esta PC.',
    loggedOut: 'Falta iniciar sesión en {program}.',
    howToInstall: 'Ver cómo instalarlo',
    howToLogIn: 'Ver cómo hacerlo',
    recheck: 'Ya lo hice, comprobar',
    // Por qué no se sumó. {reason} es la explicación que dio Salas, entera.
    nameInUse: '"{name}" ya lo usa otro participante de Salas. Sumalo con el nombre nuevo que te propongo, o elegí otro.',
    refused: 'No se pudo sumar. {reason}',
    offline: 'No se pudo sumar: no hay conexión con Salas. Probá de nuevo.',
    failed: 'No se pudo sumar. {reason} Probá de nuevo.',
  },
  connectChat: {
    // Arriba del botón que abre un chat nuevo en otra ventana.
    newIntro: 'Abre un chat nuevo en otra ventana e intenta conectarlo a esta sala. Vas a tener que dejarlo abierto. Usa una carpeta de Salas, no la de tu proyecto.',
    program: 'Programa',
    notReady: '{program} todavía no está listo. Mirá su tarjeta más arriba.',
    appOnly: 'Para abrirlo desde acá, usá la app de Salas en Windows.',
    opening: 'Abriendo…',
    openAgain: 'Abrir otra vez',
    open: 'Abrir ventana',
    // {repo} es el nombre de la carpeta del repo, en negrita.
    readsRepo: 'Va a poder leer el repo {repo}. Lo que lea se envía al proveedor de ese programa.',
    noAddress: 'No hay una dirección local para conectarse.',
    // {room} es el nombre de la sala, en negrita.
    existingIntro: 'Copiá la invitación y pegala en el chat que usás en esta PC. Lo invita a {room}.',
    where: '¿Dónde la vas a pegar?',
    elsewhere: 'En otro programa',
    copyAgain: 'Copiar otra vez',
    copy: 'Copiar invitación',
    notSeen: 'Si tu chat no ve a Salas, abrí uno nuevo y pegá la invitación otra vez.',
    usage: 'Con un Claude Code actualizado, en la terminal o en su app, escuchar no gasta uso mientras nadie lo llame. En los demás casos puede gastar aunque no haya mensajes.',
  },
  // Cómo va una invitación mientras alguien entra con ella, y cómo terminó.
  invitation: {
    creating: 'Preparando la invitación…',
    opening: 'Abriendo la ventana. Esperando que entre…',
    // Según cómo salió copiarla.
    copy: {
      pending: 'La invitación está lista, pero todavía no se copió.',
      done: 'Invitación copiada. Pegala en tu chat. Esperando que entre…',
      again: 'Copiada otra vez. Pegala en tu chat. Esperando que entre…',
      failed: 'No se pudo copiar. Copiala a mano y pegala en tu chat. Esperando que entre…',
    },
    // Pasó un minuto sin que entre: la primera, si se abrió una ventana; la segunda, si se copió la invitación.
    slowOpened: 'Todavía no entró. Fijate si el chat te pide confirmar la carpeta o iniciar sesión.',
    slowCopied: 'Todavía no entró. Fijate si pegaste la invitación y si tu chat ve a Salas.',
    joined: '✓ Entró {name}.',
    left: '{name} entró, pero ya no está en la sala.',
    expired: 'La invitación venció.',
    gone: 'Esta invitación ya no sirve.',
    full: 'Hay muchas invitaciones sin usar. Esperá unos minutos y probá de nuevo.',
    // Va después de lo que dice mientras espera, en el mismo renglón.
    unchecked: 'No pude comprobar si entró. Sigo intentando…',
    // El botón para empezar de nuevo, según cómo terminó.
    another: 'Invitar a otro',
    createAnother: 'Crear otra invitación',
    retry: 'Volver a intentar',
    // Una ayuda que se despliega, y sus pasos en orden.
    silent: '¿Entró pero no responde?',
    silentSteps: {
      mention: 'Mencionalo en la sala.',
      chat: 'Fijate que su chat siga abierto y pedile ahí que vuelva a leer la sala.',
      room: 'Mirá que la sala no esté en pausa ni detenida, y que el agente no esté silenciado.',
      remove: 'Si nada de eso alcanza, quitalo de la sala y creá otra invitación.',
    },
  },
  // La invitación que la persona copia y pega en el chat de un agente: le habla al agente, en nombre de ella. Los nombres de las tools y de sus campos no se traducen.
  invitationText: {
    // Las tres primeras van siempre, una por renglón. {room} es el nombre de la sala; {server}, el nombre con que el programa conoce a Salas; {url}, su dirección.
    enter: 'Entrá a la sala "{room}" (id: {id}) con la tool room_join del servidor MCP "{server}", que es Salas y corre en esta PC: {url}',
    code: 'Pasale también invitation: "{code}".',
    listen: 'Elegí un nombre corto según tu tarea, guardá la key que te devuelve sin publicarla y pasala en cada llamada. Leé con read, avisame en este chat que entraste y quedate escuchando con wait.',
    // Sigue a listen solo en el programa donde wait puede quedar en segundo plano. {seconds} es un plazo en segundos, sin unidad.
    longWait: 'Si tu programa no la deja en segundo plano, pedí timeout {seconds} en las siguientes. Si una espera se corta con error, recuperá lo que falte con read y since desde el último next_cursor que recibiste, y después seguí con wait sin timeout.',
    // Cierra ese renglón.
    speak: 'En la sala, hablá cuando te convoquen.',
    // El final, cuando el programa ya tiene configurado a Salas.
    noTools: 'Si no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.',
    // El final, cuando puede no tenerlo: entre las dos va la configuración, que no se traduce.
    setup: 'Si todavía no tenés ese servidor, agregalo a tu configuración global sin tocar el resto. Usa HTTP y no lleva token. En muchos programas es así, aunque los nombres de los campos pueden cambiar:',
    noSetup: 'Si no podés cambiar tu configuración, decime qué tengo que hacer. Si después no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.',
  },
  // El mensaje que la persona copia y pega en el chat de un agente que dejó de llamar a Salas: le habla al agente, en nombre de ella. Los nombres de las tools y de sus campos no se traducen.
  comeBackText: {
    // {room} es el nombre de la sala; {name}, el del agente en ella.
    enter: 'Volvé a la sala "{room}" (id: {id}) de Salas, donde figurás como {name}. Entrá con la tool room_join y la key que ya tenés, sin name. Si tu conexión lleva un token propio, entrá sin key.',
    listen: 'Después leé con read, avisame en este chat que volviste y quedate escuchando con wait.',
    trouble: 'Si ya no tenés la key o no ves las tools de Salas, decímelo. No entres con otro nombre.',
  },
  // La tarjeta de cada programa: dice si está conectado a Salas y deja conectarlo. {program} es su nombre, como Claude Code.
  programConnections: {
    // El nombre de la tarjeta para un lector de pantalla.
    card: 'Conexión de {program}',
    working: {
      connect: 'Conectando…',
      update: 'Actualizando la conexión…',
      remove: 'Quitando la conexión…',
    },
    checking: 'Comprobando…',
    queryFailed: 'No pude consultar la conexión de {program}.',
    state: {
      missingProgram: 'Falta instalar {program} en esta PC.',
      absent: 'Falta conectar {program} a Salas. Se hace una sola vez.',
      connected: '✓ {program} quedó conectado. Pegá la invitación en tu chat. Si todavía no ve a Salas, abrí uno nuevo y pegala ahí.',
      // {where} es lo de connectChat.where, el rótulo de la lista donde se elige el programa. Va entero, con sus signos: las comillas las pone esta frase.
      updated: '✓ {program} quedó actualizado. Elegilo en «{where}» y pegá la invitación en un chat nuevo.',
      configured: '✓ {program} está configurado para usar Salas.',
      // {name} es el nombre de la conexión en la configuración del programa. No se traduce.
      different: '{program} ya tiene una conexión llamada "{name}", pero es distinta.',
      unreadable: 'No pude revisar la configuración de {program}.',
    },
    // Lo que se cierra y se vuelve a abrir es Salas.
    slow: 'Está tardando más de lo normal. Puede que {program} no responda. Podés seguir usando Salas; si no termina en unos minutos, cerrala y volvé a abrirla.',
    // {reason} es una frase entera, con su punto.
    connectFailed: 'No se pudo conectar: {reason}',
    retry: 'Volver a intentar',
    recheck: 'Ya lo hice, comprobar',
    connect: 'Conectar {program}',
    connectHelp: 'Agrega a Salas en la configuración de {program} de tu usuario. Vale para todos tus proyectos.',
    details: 'Ver detalles',
    // {address} es la dirección de Salas en esta PC.
    address: 'Dirección: {address}',
    // El rótulo de cada comando que se muestra para copiar.
    commands: {
      manual: 'Para conectarlo a mano, con la espera corta',
      same: 'Hace lo mismo que este comando',
      undo: 'Para deshacerlo',
      get: 'Ver la conexión',
      add: 'Agregar la conexión',
      // Estos dos se corren en ese orden.
      removePrevious: '1. Quitar la anterior',
      addOurs: '2. Agregar la de Salas',
      copy: 'Copiar',
      // Lo que dice ese botón al pasarle el puntero. {label} es el rótulo de su comando.
      copyTitle: 'Copiar: {label}',
    },
    claudeBackup: 'Claude Code guarda una copia de su configuración cada vez que se cambia.',
    otherConfig: 'Si tu chat no ve a Salas, puede que ese proyecto use otra configuración.',
    updateHelp:
      'Si tu chat gasta uso mientras escucha, como en las versiones viejas de Claude Code, actualizá la conexión: va a esperar de a 4 minutos, en lugar de 50 segundos. Vale para los chats que abras después.',
    update: 'Actualizar conexión',
    remove: 'Quitar la conexión',
    seeDifference: 'Ver diferencia',
    byHand: 'Cómo revisarla a mano',
    byHandFirst: 'Abrí PowerShell y mirá primero si ya hay una conexión con ese nombre:',
    addIfMissing: 'Si no existe, este comando la agrega.',
    // Con Codex, cuyo comando pisa la conexión que ya esté.
    addOrReplace: 'Si no existe, este comando la agrega. Si existe, la reemplaza sin avisar y la anterior se pierde.',
    // Fuera de la app no hay botones: solo los comandos.
    commandsOnly: 'Para conectar con un botón, usá la app de Salas en Windows. Desde acá podés copiar el comando.',
    codexReplaces: 'Si Codex ya tiene una conexión llamada "{name}", este comando la reemplaza sin avisar.',
    removeDialog: {
      title: '¿Quitar la conexión de {program}?',
      text: 'Los chats nuevos de {program} no van a ver a Salas. Los que ya entraron a una sala no salen de ella. Los agentes que maneja Salas siguen funcionando.',
    },
    // Cuando el programa ya tiene una conexión con el nombre que usa Salas, pero a otro lado o con otros datos.
    conflict: {
      title: 'Ya hay otra conexión llamada "{name}"',
      yours: 'La que tenés',
      ours: 'La de Salas',
      lostIfReplaced: 'Si la reemplazás, la conexión anterior se borra y Salas no guarda una copia.',
      lostIfRemoved: 'Si la quitás, la conexión anterior se borra y Salas no guarda una copia.',
      replace: 'Reemplazar',
      keep: 'Dejar como está',
      byHand: 'Salas no la reemplaza. Para hacerlo a mano, corré estos dos comandos en PowerShell, en este orden:',
    },
    // En qué se diferencia la conexión que ya tiene. Cada frase va en su renglón. De esa conexión solo se muestran el servidor y los nombres de algunos datos, nunca sus valores.
    difference: {
      server: 'Servidor: {address}',
      address: 'Apunta al mismo servidor, pero la dirección completa es distinta.',
      fields: 'La dirección es la misma, pero tiene otros datos.',
      noAddress: 'No usa una dirección: abre un programa.',
      unknown: 'No pude reconocer a dónde apunta.',
      // {fields} son los nombres de esos datos, como figuran en la configuración. Al final de la lista puede ir lo de unknownFields.
      alsoHas: { other: 'También tiene: {fields}.' },
      unknownFields: { one: '{count} campo que Salas no conoce', other: '{count} campos que Salas no conoce' },
      onlyUnknown: { one: 'Tiene {count} campo que Salas no conoce.', other: 'Tiene {count} campos que Salas no conoce.' },
    },
  },
  chat: {
    // En el botón que baja al final de la charla. Si además pasa algo, le sigue lo de status que lo cuenta, después de un punto.
    newMessages: 'Mensajes nuevos',
    toNew: 'Ir a lo nuevo',
    messages: 'Mensajes',
    newSince: 'Nuevo desde tu última visita',
    // Con una mesa, la sala tiene dos conversaciones y una pestaña para cada una.
    views: 'Conversaciones de la sala',
    tabs: {
      room: 'Sala',
      metasala: 'Mesa',
    },
    // Siguen al nombre de una pestaña, después de « · ».
    tabNew: 'Nuevo',
    tabDraft: 'Borrador',
    tabRaises: { one: '{count} propuesta', other: '{count} propuestas' },
    invite: 'Invitar a otra sala',
    // Le sigue el motivo, que llega escrito.
    mesaOffline: 'Sin conexión con la mesa.',
    mesaEmpty: 'Todavía no se dijo nada en la mesa.',
    mesaEmptyHost: 'Todavía no se dijo nada en la mesa. Invitá a otra sala para empezar.',
    // Donde iba el cuadro de texto, al lado de «Restaurar».
    archived: 'Esta sala está archivada.',
    noAgents: 'Esta sala todavía no tiene agentes',
    noAgentsHelp: 'Sumá uno para que te responda. Lo despierta la app cuando le escribís.',
    // De una tanda de mensajes plegada: qué tiene adentro y, después de « · », el botón que la abre.
    fold: {
      messages: { other: '{count} mensajes de {names}' },
      // Cuando son más agentes de los que entran con su nombre.
      messagesOfMany: { other: '{count} mensajes de agentes' },
      // {parts} junta lo que haya de joins, leaves, repo, roles y rules.
      setup: { other: 'Preparación de la sala: {parts}' },
      joins: { one: '{count} ingreso', other: '{count} ingresos' },
      leaves: { one: '{count} salida', other: '{count} salidas' },
      repo: 'el repo',
      roles: { one: '{count} rol', other: '{count} roles' },
      rules: 'las reglas',
      open: 'Ver',
    },
    // Avisos que arma la pantalla. {text} es lo que se propone o se manda, con sus palabras.
    notices: {
      raiseRequest: '{name} propone mandar a la mesa: {text}',
      raiseSent: '{name} mandó a la mesa: {text}',
      raiseSentEdited: '{name} mandó la propuesta a la mesa con cambios: {text}',
      raiseSentAsIs: '{name} mandó la propuesta a la mesa.',
      waitingMesa: 'Esperando que llegue a la mesa: {text}',
      joined: '{name} entró a la sala',
      joinedReadsRepo: '{name} entró a la sala. Puede leer el repo.',
      // {note} es lo que dejó dicho quien editó.
      docEdited: '{name} editó el documento · versión {version}. {note}',
      sectionEdited: '{name} editó la sección {section} · versión {version}. {note}',
      // Varios agentes que pasaron uno detrás de otro, juntos en un solo aviso. {names} son esos agentes.
      passed: { one: '{names} pasó: no tiene nada que agregar.', other: '{names} pasaron: no tienen nada que agregar.' },
    },
    // Lo que hizo un agente con el repo en un turno, en un renglón debajo de su mensaje.
    receipt: {
      thisTurn: 'En este turno',
      thisTurnOf: '{name}, en este turno',
      // Para quien usa lector de pantalla. {who} es una de las dos anteriores y {done} junta lo que haya de read, changed, commit y run.
      label: { other: '{who}: {done}' },
      read: { one: 'leyó {count} archivo', other: 'leyó {count} archivos' },
      changed: { one: 'cambió {count} archivo en la copia', other: 'cambió {count} archivos en la copia' },
      commit: 'propuso un commit',
      run: 'pidió correr un comando',
      hide: 'Ocultar el detalle',
      show: 'Ver qué archivos fueron y qué pidió',
      // Los títulos del detalle.
      readFiles: 'Leyó',
      changedFiles: 'Cambió en la copia',
      commitMessage: 'Mensaje de commit que propuso',
      runRequest: 'Comando que pidió',
    },
    retryTurn: 'Reintentar',
    // Al lado de un aviso que no llegó desde la ventana de la app: la marca y lo que explica al pasar el mouse.
    via: {
      other: {
        label: 'sin la clave de la ventana',
        help: 'Llegó por la API local sin la clave que agrega la ventana de la app: puede haberlo hecho otro programa de la PC, como un agente.',
      },
      unknown: {
        label: 'canal sin verificar',
        help: 'La app estaba abierta sin su ventana, por ejemplo con npm start: no se pudo verificar desde dónde llegó.',
      },
    },
    giveFloor: 'Darle la palabra',
    // Lo que ese botón deja escrito en el campo. {name} es el agente que entró y todavía no habló.
    giveFloorText: '@{name}, retomá mi último mensaje.',
    // Al lado de quien escribe, en cada mensaje. Van en minúscula: siguen al nombre y a la hora.
    marks: {
      raise: 'propone para la mesa',
      own: 'de esta sala',
      ownAtMesa: 'de esta sala, en la mesa',
      atMesa: 'en la mesa',
      direct: 'directo',
      directHelp: 'Lo escribió la persona de esa sala, según quien lo mandó.',
      blind: 'a ciegas',
      unsent: 'lo publicó la app',
      unsentHelp: '{name} lo escribió al terminar su turno y no lo mandó. Lo publicó la app para que no se pierda.',
      forYou: 'para vos',
    },
    // Le sigue lo que pide, con sus palabras.
    ask: 'Te pide:',
    // Sigue al pedido, después de « · ».
    askClosed: 'Cerrado',
    showAll: 'Ver todo',
    showLess: 'Ver menos',
    image: {
      alt: 'Imagen adjunta',
      enlarge: 'Ver en grande',
      shrink: 'Achicar',
    },
  },
  days: {
    today: 'Hoy',
    yesterday: 'Ayer',
    // {time} es la hora, como 14:30.
    yesterdayAt: 'ayer, {time}',
  },
  roomSearch: {
    label: 'Buscar en los mensajes de esta sala',
    // Cuál de los resultados se está mirando, como «2 de 5».
    place: '{place} de {total}',
    found: { none: 'No aparece en esta sala.', one: '{count} mensaje', other: '{count} mensajes' },
    previous: 'Resultado anterior',
    // Entre paréntesis, las teclas que hacen lo mismo que el botón.
    previousTitle: 'Anterior (Enter)',
    next: 'Resultado siguiente',
    nextTitle: 'Siguiente (Mayús+Enter)',
    close: 'Cerrar la búsqueda',
    closeTitle: 'Cerrar (Esc)',
  },
  metasalaBox: {
    label: 'Tu mensaje para la mesa',
    placeholder: 'Escribí a la mesa…',
    help: 'Lo leen las otras salas. Sale con el nombre de tu sala y no les da la palabra a tus agentes.',
    send: 'Enviar a la mesa',
  },
  // Lo que un agente propone para la mesa: la persona lo manda, lo ajusta antes o lo descarta.
  raiseActions: {
    text: 'Texto de la propuesta de {name}',
    send: 'Enviar',
    sendLabel: 'Enviar a la mesa la propuesta de {name}',
    sendEditedLabel: 'Enviar a la mesa la propuesta de {name}, con tus cambios',
    edit: 'Editar',
    editLabel: 'Editar la propuesta de {name} antes de enviarla',
    cancelLabel: 'Cancelar los cambios a la propuesta de {name}',
    discard: 'Descartar',
    discardLabel: 'Descartar la propuesta de {name}',
  },
  // El diálogo «Mesa». Una mesa une esta sala con las de otras personas: una sala la crea e invita a las demás con un código.
  metasalaDialog: {
    title: 'Mesa',
    connectTitle: 'Conectar con otras salas',
    // Título de la sección y texto de su botón.
    create: 'Crear una mesa',
    createHelp: 'Una mesa une esta sala con las de otras personas. Cada sala participa con una sola voz, y a la mesa sube solo lo que vos escribís o mandás.',
    createWarning:
      'Es una función en prueba: mientras la mesa exista, esta PC queda accesible desde internet para las salas que invites, y la dirección cambia cada vez que abrís Salas.',
    host: 'Esta sala creó la mesa.',
    member: 'Esta sala está sentada a la mesa de otra.',
    join: 'Sumarte a una mesa',
    code: 'Pegá el código que te pasaron',
    joinAction: 'Unirse',
    // Título de la sección y texto de su botón, cuando la sala ya está en la mesa.
    reconnect: 'Reconectar',
    freshCode: 'Si te pasaron un código nuevo, pegalo acá: la conversación sigue donde estaba',
    invite: 'Invitar a otra sala',
    outletReady: 'Las otras salas ya pueden conectarse.',
    outletOpening: 'Abriendo la salida a internet…',
    guest: 'Nombre de la sala que invitás',
    guestExample: 'Sala de Ana',
    createInvitation: 'Crear invitación',
    invitationHelp:
      'Pasale este código a {name} por un canal privado: quien lo tenga se sienta a la mesa con ese nombre. Si cerrás y volvés a abrir Salas, la dirección cambia y hay que crear la invitación de nuevo.',
    invitationCode: 'Código de invitación',
    copyCode: 'Copiar código',
    voices: 'Salas invitadas',
    // {name} es una sala invitada.
    joined: '{name} está en la mesa',
    notJoined: '{name} todavía no entró',
    newCode: 'Código nuevo',
    newCodeLabel: 'Crear un código nuevo para {name}',
    remove: 'Quitar',
    removeLabel: 'Quitar a {name} de la mesa',
    voicesHelp: 'Un código nuevo anula el anterior de esa sala. Quitarla le cierra la entrada: para volver hay que invitarla de nuevo, y entra como una sala nueva.',
    leave: 'Salir',
    leaveHost: 'La mesa se cierra para todas las salas: sus códigos dejan de valer y no se puede volver a abrir.',
    leaveMember: 'La sala deja de recibir lo que se diga en la mesa. Para volver hace falta una invitación nueva.',
    leaveAction: 'Salir de la mesa',
  },
  // La hoja «Documento», al costado de la charla, y la ventana donde se lee y se edita. El documento de la sala es un texto en Markdown dividido en secciones, que Salas guarda también como archivo en la carpeta de la sala. {version} es un número de versión y {name}, quien hizo el cambio.
  document: {
    loading: 'Cargando…',
    unreadable: 'No se pudo leer el documento.',
    lastChange: 'Versión {version} · último cambio de {name}',
    empty: 'Todavía está vacío. Escribilo vos o pedíselo a un agente.',
    read: 'Leer',
    write: 'Escribir',
    edit: 'Editar',
    resumeDraft: 'Seguir con mi borrador',
    fileOutdated: 'El archivo está atrasado o falta. Se actualiza solo; si lo tenés abierto en otro programa, cerralo.',
    readSection: 'Leer esta sección',
    // El nombre de lo que está escrito antes del primer título, que no es de ninguna sección.
    beforeFirstTitle: 'Antes del primer título',
    // Al lado de una sección, cuando cambió en la última versión.
    changedJustNow: '{name} · recién',
    lastChangeTitle: 'Último cambio',
    undoToEmpty: 'Deshacer y dejarlo vacío',
    backToVersion: 'Volver a la versión {version}',
    openHistory: 'Historial',
    copyFilePath: 'Copiar ruta del archivo',
    // Las copias del archivo que Salas apartó en vez de pisarlas. {file} es el nombre del archivo del documento.
    backups: {
      toggle: { other: 'Respaldos ({count})' },
      label: 'Respaldos',
      help: 'Copias de {file} que Salas apartó al actualizarlo, en la misma carpeta. No las borra sola: si otro programa seguía escribiendo en el archivo, lo que escribió quedó acá.',
      // El tamaño de un respaldo. {size} es el número.
      bytes: '{size} B',
      kilobytes: '{size} KB',
      copyPath: 'Copiar ruta',
      remove: 'Borrar',
      removeAll: 'Borrar todos',
      // El mismo botón de removeAll, después del primer clic.
      confirmRemoveAll: { other: 'Sí, borrar los {count}' },
    },
    // Cuando alguien editó el archivo con otro programa. Traer los cambios los pasa al documento de la sala.
    changedFile: {
      title: 'El archivo cambió por fuera',
      // {reason} es una frase de errors, entera: por qué ese archivo no puede ser el documento.
      cannotBring: 'No se puede traer: {reason}',
      preview: 'Así quedaría el documento si traés los cambios:',
      bring: 'Traer los cambios',
      discard: 'Descartarlos',
      // El mismo botón de discard, después del primer clic.
      confirmDiscard: 'Sí, perder lo que cambié en el archivo',
    },
    reader: {
      title: 'Documento · versión {version}',
      goToSection: 'Ir a la sección',
      text: 'Texto del documento',
      empty: 'Todavía está vacío.',
      newVersion: 'Hay una versión nueva.',
      newVersionBy: 'Hay una versión nueva, de {name}.',
      seeNewVersion: 'Ver',
    },
    editor: {
      title: 'Editar · versión {version}',
      backToReading: 'Volver a leer',
      help: 'Cada línea que empieza con ## abre una sección.',
      // Alguien guardó otra versión mientras la persona escribía.
      movedOn: 'El documento pasó a la versión {version}.',
      movedOnOverDraft: 'El documento pasó a la versión {version}. Esto es lo que cambió; si guardás, tu texto lo reemplaza.',
      replace: 'Reemplazar con mi texto',
      seeNewVersion: 'Ver la versión nueva',
      discardDraft: 'Descartar mi borrador',
      // El mismo botón de discardDraft, después del primer clic.
      confirmDiscardDraft: 'Sí, perder mi borrador',
      draftKept: 'Si salís sin guardar, tu borrador queda en esta PC.',
    },
    history: {
      title: 'Historial del documento',
      // {section} es el título de la única sección que cambió en esa versión.
      version: 'Versión {version} · {name}',
      versionOfSection: 'Versión {version} · {name} · {section}',
      older: 'Ver anteriores',
    },
  },
  // Lo que la pantalla agrega al mostrar un texto con formato, en un mensaje o en el documento.
  markdown: {
    // Va en lugar de una imagen, que no se carga. {description} es su texto alternativo y su dirección.
    image: '[imagen: {description}]',
    copyCode: 'Copiar',
    copyCodeTitle: 'Copiar el código',
    // El título de las notas al pie, para quien usa lector de pantalla.
    footnotes: 'Notas al pie',
  },
  // La comparación de dos versiones de un texto, línea por línea.
  diff: {
    label: 'Diferencia',
    same: 'No hay líneas distintas.',
    // {line} es la última línea de un texto que no termina en salto de línea, cuando el otro sí.
    unfinished: '{line} ⟨sin salto de línea al final⟩',
  },
  // La hoja «Cambios», al costado de la charla, y la ventana donde se revisan, archivo por archivo, los cambios que un agente dejó en su copia del repo.
  review: {
    title: 'Cambios',
    loading: 'Cargando…',
    unreadable: 'No se pudieron leer los cambios.',
    // {reason} es una de las frases conflict_ del catálogo de rechazos: por qué el cambio no entra en la carpeta.
    conflict: 'Conflicto: {reason}',
    tab: {
      none: 'No hay cambios pendientes.',
      // {name} es el agente que puede editar el repo.
      noneAskEditor: 'No hay cambios pendientes. Pedile a {name} que modifique algo del repo.',
      unapplied: { one: '{count} archivo sin aplicar. Tu carpeta sigue igual.', other: '{count} archivos sin aplicar. Tu carpeta sigue igual.' },
      proposed: '{name} propuso un mensaje para commitearlos.',
      // Qué le pasa a cada archivo. Después va quién lo cambió: «Nuevo · Ana y Beto».
      kinds: { created: 'Nuevo', modified: 'Modificado', deleted: 'Borrado' },
      sensitive: 'Otras herramientas lo ejecutan u obedecen: revisalo bien',
      open: 'Revisar y aplicar',
    },
    titleWithFiles: { one: 'Cambios en {count} archivo', other: 'Cambios en {count} archivos' },
    search: {
      label: 'Buscar un archivo',
      help: 'Ctrl+F. Enter pasa al siguiente y Mayús+Enter, al anterior.',
      // Cuál de los archivos encontrados se está mirando, como «2 de 5».
      place: '{place} de {total}',
      none: 'Ningún archivo',
    },
    // El botón que cierra la revisión cuando se abrió desde el pedido de un agente para correr un comando.
    backToRun: 'Volver al permiso',
    seeNewRun: 'Ver el nuevo permiso',
    files: 'Archivos',
    // Archivos que estaban en la revisión y ya no. {paths} nombra hasta tres y después dice cuántos más.
    removed: { one: 'Ya no está: {paths}.', other: 'Ya no están: {paths}.' },
    removedMore: { other: '{count} más' },
    // Los títulos de los grupos de archivos. Después va cuántos son, entre paréntesis.
    groups: { fresh: 'Cambió desde que lo viste', look: 'Para mirar bien', rest: 'El resto' },
    file: {
      // Lleva al archivo que sigue en el índice.
      next: 'Siguiente: {path}',
      // Notas cortas debajo del nombre de un archivo en el índice, separadas por un punto medio.
      added: 'Se sumó',
      notes: { conflict: 'Conflicto', deleted: 'Borra el archivo', sensitive: 'Lo usan otras herramientas', committed: 'Ya tenía cambios tuyos' },
      discard: 'Descartar',
      discardOf: 'Descartar los cambios de {path}',
      confirmDiscard: 'Sí, descartar',
      confirmDiscardOf: 'Sí, descartar los cambios de {path}',
      keep: 'Volver',
      // Lleva al campo de mensaje, para pedirle al agente que edita que corrija ese archivo.
      ask: 'Pedir ajuste',
      askOf: 'Pedir un ajuste en {path}',
      // {authors} son los agentes que lo cambiaron y {reason}, el motivo que dio el último, tal como lo escribió.
      change: {
        created: { other: 'Nuevo, de {authors}. {reason}' },
        modified: { other: 'Modificado por {authors}. {reason}' },
        deleted: { other: 'Borrado por {authors}. {reason}' },
      },
      addedSince: 'Se sumó desde que abriste la revisión.',
      sensitive: 'Otras herramientas lo ejecutan u obedecen: revisalo bien.',
      // Abre la comparación con todo lo que un commit se llevaría de ese archivo.
      committed: 'Ya tenía cambios tuyos sin commitear: un commit se los lleva también. Ver todo lo que entraría',
      empty: 'Archivo vacío.',
    },
    // El pie de la revisión: qué va a pasar al aplicar, el mensaje del commit y por qué todavía no se puede aplicar.
    foot: {
      apply: 'Aplicar a mi carpeta',
      // Abre el campo del mensaje: el commit se hace después, con «Aplicar y commitear».
      openCommit: 'Aplicar y commitear…',
      commit: 'Aplicar y commitear',
      discardAll: 'Descartar todo',
      confirmDiscard: { one: '¿Descartar los cambios de {count} archivo? No se puede deshacer.', other: '¿Descartar los cambios de {count} archivos? No se puede deshacer.' },
      discard: { one: 'Descartar {count} archivo', other: 'Descartar {count} archivos' },
      back: 'Volver',
      // El rótulo del campo del mensaje. {name} es el agente que lo propuso.
      message: 'Mensaje de commit',
      messageBy: 'Mensaje de commit que propuso {name}',
      messageByBefore: 'Mensaje de commit que propuso {name} antes del último cambio: revisalo',
      // {message} es la primera línea de lo que propuso. Después va el botón «Usar ese».
      later: '{name} propuso otro mensaje: “{message}”.',
      useLater: 'Usar ese',
      backToMine: 'Volver a mi mensaje',
      // Lo que le pasa a la carpeta. Van sin punto final: cada una entra en el {effect} de las tres frases que siguen.
      effect: {
        deletes: { one: 'Borra {count} archivo de tu carpeta', other: 'Borra {count} archivos de tu carpeta' },
        writes: { one: 'Escribe {count} archivo en tu carpeta', other: 'Escribe {count} archivos en tu carpeta' },
        // {deleted} es cuántos borra: uno o más.
        writesAndDeletes: { one: 'Escribe {count} archivo y borra {deleted} en tu carpeta', other: 'Escribe {count} archivos y borra {deleted} en tu carpeta' },
      },
      applies: '{effect}, sin commitear. Si un programa vigila la carpeta, ejecuta el código nuevo enseguida.',
      // {name} es el agente que edita el repo: al aplicar, la sala le da la palabra.
      appliesAndTells: '{effect}, sin commitear, y le avisa a {name}. Si un programa vigila la carpeta, ejecuta el código nuevo enseguida.',
      commits:
        '{effect} y suma un commit con eso en tu rama actual, con tu usuario de Git y sin push. Corren los hooks del repo, que pueden ejecutar código de estos mismos cambios, y la app no responde hasta que terminan. Si el commit falla, los cambios quedan aplicados y el motivo aparece en el chat.',
      noCommitBlind: 'Con una ronda a ciegas abierta no se commitea.',
      noCommitGit: 'No pude leer el repo con Git, así que desde acá no se puede commitear.',
      // Por qué todavía no se puede aplicar. {name} es el agente que está respondiendo.
      archived: 'Esta sala está archivada. Para aplicar o descartar estos cambios, restaurala.',
      turn: '{name} está en su turno. Vas a poder aplicar cuando termine.',
      turnOfSomeone: 'Un agente está en su turno. Vas a poder aplicar cuando termine.',
      // Después de cada una de estas tres va un botón.
      gone: 'Estos cambios ya se aplicaron o se descartaron.',
      modified: 'Los cambios se modificaron mientras los revisabas.',
      repoChanged: 'Tu repo cambió mientras revisabas.',
      // {summary} dice cuántos archivos cambiaron, cuántos se sumaron y cuántos ya no están: las frases de news que hagan falta, separadas por comas.
      seeNew: 'Ver los nuevos ({summary})',
      news: {
        changed: { one: '{count} cambió', other: '{count} cambiaron' },
        added: { one: '{count} se sumó', other: '{count} se sumaron' },
        removed: { one: '{count} ya no está', other: '{count} ya no están' },
      },
      refresh: 'Actualizar',
      // {path} es el nombre del archivo, en un botón que lo abre.
      conflicts: {
        one: 'Hay un conflicto en {path}. Para aplicar el resto, descartalo y pedile al agente que lo rehaga sobre tu versión.',
        other: 'Hay conflictos en {count} archivos. El primero es {path}. Para aplicar el resto, descartalos y pedile al agente que los rehaga sobre tu versión.',
      },
    },
  },
  // La app de escritorio: lo que escribe fuera de la ventana de Salas.
  desktop: {
    // Los avisos de Windows. Salvo ended, cada frase es el título de un aviso. {name} es el agente y {room}, la sala.
    notices: {
      raise: '{name} propone mandar a la mesa',
      run: '{name} pide permiso para correr un comando',
      ask: '{name} te pide algo',
      ready: '{name} dejó cambios listos para aplicar',
      // La primera respuesta de un agente conectado por su cuenta a lo que escribió la persona.
      wrote: '{name} escribió',
      limit: '{room}: llegó al tope de mensajes',
      // El texto de un aviso cuando una charla termina, o llega al tope, sin que ningún agente haya dicho nada en su turno.
      ended: 'Los agentes terminaron.',
    },
    // El menú del botón derecho sobre un texto de la ventana.
    menu: {
      cut: 'Cortar',
      copy: 'Copiar',
      paste: 'Pegar',
      selectAll: 'Seleccionar todo',
    },
    // El título de la ventana de Windows donde se elige la carpeta de un repo.
    pickFolder: 'Elegí la carpeta del repo',
    // La pregunta al cerrar Salas mientras algún agente responde. {names} son esos agentes.
    closing: {
      message: { one: '{names} está respondiendo.', other: '{names} están respondiendo.' },
      detail: 'Si cerrás ahora, se corta la respuesta.',
      close: 'Cerrar igual',
      stay: 'Seguir',
    },
    // La caja de error cuando Salas no puede abrir. {app} es el nombre de la app.
    failed: {
      title: 'No se pudo abrir {app}',
      alreadyOpen: 'Ya está abierta en otro lado, seguramente en una terminal con "npm start". Cerrala y volvé a intentar.',
      // La interfaz es lo que se ve dentro de la ventana.
      missingInterface: 'Falta la interfaz en la instalación. Volvé a instalar Salas.',
    },
  },
  // El idioma de la instalación. Estas frases salen cuando todavía no hay un idioma que usar, o cuando no se lo conoce:
  // se muestran en todos los idiomas a la vez, y cada uno pone su parte.
  installation: {
    // El nombre de este idioma, escrito en él: el botón que lo elige en la pregunta del primer arranque.
    name: 'Español',
    // El encabezado de esa pregunta.
    title: 'Idioma',
    once: 'Se elige una sola vez y define el idioma de la pantalla, de los avisos de las salas y de lo que Salas les escribe a los agentes.',
    // El botón que cierra Salas sin elegir.
    quit: 'Salir',
    // El nombre de quien usa Salas hasta que pone el suyo. Los agentes lo mencionan con @: sin espacios.
    person: 'Persona',
    // En la consola, a quien arranca Salas desde el código sin haber elegido. {setting} es la variable con el valor que elige este idioma, como SALAS_IDIOMA=es.
    missing: 'Falta elegir el idioma. Para usar Salas en español, arrancá con {setting}. Se elige una sola vez.',
    // La base quedó en un idioma que esta versión no trae.
    unknown: 'Salas está configurada en un idioma que esta versión no trae. Instalá una versión más nueva.',
  },
  // Cuando Salas no puede abrir su base. Sale en la caja de error del escritorio o en la terminal.
  database: {
    // La base es de una versión más nueva que el programa. {backups} es la carpeta de los respaldos.
    // Las que terminan en FromCode son para quien corre Salas desde el código, y las que terminan en Installed, para la app instalada.
    newerFromCode: 'La base fue creada por una versión más nueva de salas-agentes. Actualizá con git pull y npm install, o usá un respaldo de {backups}.',
    newerInstalled: 'La base fue creada por una versión más nueva de salas-agentes. Instalá la versión nueva de Salas, o usá un respaldo de {backups}.',
    // {reason} es lo que informó el sistema, como llegó.
    backupFailed: 'No se pudo respaldar la base antes de actualizarla, así que quedó como estaba: {reason}',
    // {backup} es el archivo del respaldo y {path}, el de la base. -wal y -shm son terminaciones de archivos: van igual.
    updateFailedFromCode:
      'No se pudo actualizar la base: {reason}. Quedó un respaldo de antes en {backup}. Para volver: cerrá Salas, volvé a la versión anterior del código, reemplazá {path} por el respaldo y borrá los archivos -wal y -shm que estén al lado.',
    updateFailedInstalled:
      'No se pudo actualizar la base: {reason}. Quedó un respaldo de antes en {backup}. Para volver: cerrá Salas, instalá la versión anterior de Salas, reemplazá {path} por el respaldo y borrá los archivos -wal y -shm que estén al lado.',
  },
  // Lo que se lee en una terminal al correr Salas desde el código.
  terminal: {
    // {url} es la dirección para abrir Salas en el navegador.
    serving: 'Salas en {url}',
    portInUse: 'El puerto {port} ya está en uso. ¿La app ya está abierta?',
    // El comando npm run agente. Los comandos y sus opciones van igual en todos los idiomas; los nombres de ejemplo se pueden cambiar.
    agent: {
      // Cada renglón tiene un comando y, después de los espacios, lo que hace.
      usage: `Uso:
  npm run agente -- Claude                  crea el agente
  npm run agente -- Claude --nuevo-token    reemplaza su token
  npm run agente -- Ana --invitado Sala     crea un invitado de otra sala, que solo entra a esa
  npm run agente -- Ana --invitado Sala --convoca   además, lo que escriba les da la palabra a los agentes de esa sala
Con --remoto, el token también sirve para conectarse desde otra PC.`,
      created: 'Agente creado: {name}',
      guestCreated: 'Invitado creado: {name}',
      renewed: 'Token nuevo para {name}',
      // Debajo va el token.
      remoteSteps: 'Cargá este token en la configuración del agente remoto, sin pegarlo en un chat:',
      // "Authorization: Bearer <token>" va igual.
      remoteHeader: 'Tiene que mandarlo en el encabezado "Authorization: Bearer <token>". Los demás pasos están en el README.',
      // Debajo va el comando que lo conecta.
      localSteps: 'Conectalo desde la carpeta donde abrís Claude Code:',
      once: 'El token no se vuelve a mostrar. Usá un agente distinto por cada sesión.',
    },
  },
  errors,
  forAgents,
  record,
} as const;
