import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formats, recordText, sentences } from '../src/server/recordText.ts';
import { recordFormats } from '../src/shared/formats.ts';
import type { RecordNotice } from '../src/shared/recordNotice.ts';
import { es } from '../src/shared/texts/es.ts';
import { setLanguage, textsOf, type InstallLanguage } from '../src/shared/texts/index.ts';
import { isForms, type Catalog, type Message } from '../src/shared/texts/write.ts';

const phrasesIn = (node: Message | Catalog, path = ''): string[] =>
  typeof node === 'string' || isForms(node) ? [path] : Object.entries(node).flatMap(([key, child]) => phrasesIn(child, path ? `${path}.${key}` : key));

function written(language: InstallLanguage): Record<string, string | string[]> {
  const { room, rules, person, agent, ask, blind, message, turn, program, repo, changes, document, commit, run, table, names } = textsOf(language).record;
  const [file, aside, kept] = ['documento.md', 'documento.md.salas-1a2b-3c4d5e6f.old', 'documento.md.salas-1a2b-3c4d5e6f.nuevo'];
  const command = 'npm test';
  const several = ['Ana', 'Beto', 'Caro'];
  return {
    'room.renamed': room.renamed({ former: 'Una', name: 'Otra' }),
    'room.paused': room.paused,
    'room.resumed': room.resumed,
    'room.stopped': room.stopped,
    'room.limit': room.limit({ max: 6 }),
    'rules.everyone': rules.everyone,
    'rules.mentioned': rules.mentioned,
    'rules.uncapped': rules.uncapped,
    'rules.capped': [rules.capped({ count: 1 }), rules.capped({ count: 6 })],
    'rules.tableAnswered': rules.tableAnswered,
    'rules.tableWaits': rules.tableWaits,
    'rules.max': rules.max({ former: 6, max: 10 }),
    'rules.maxForLater': rules.maxForLater({ former: 6, max: 10 }),
    'rules.full': rules.full,
    'rules.fullAfterBlind': rules.fullAfterBlind,
    'rules.freedPaused': rules.freedPaused,
    'rules.freed': rules.freed,
    'person.renamed': person.renamed({ former: 'Ada', name: 'Eva' }),
    'agent.left': agent.left({ name: 'Ana' }),
    'agent.removed': agent.removed({ name: 'Ana' }),
    'agent.muted': agent.muted({ name: 'Ana' }),
    'agent.unmuted': agent.unmuted({ name: 'Ana' }),
    'agent.role': agent.role({ name: 'Ana', role: 'Revisa {todo}' }),
    'agent.noRole': agent.noRole({ name: 'Ana' }),
    'ask.closed': [ask.closed({ names: ['Ana'], count: 1 }), ask.closed({ names: several, count: 3 })],
    'ask.withdrawn': ask.withdrawn({ name: 'Ana' }),
    'blind.ended': blind.ended,
    'blind.lost': blind.lost,
    'blind.answered': [blind.answered({ names: [], count: 0 }), blind.answered({ names: ['Ana'], count: 1 }), blind.answered({ names: several, count: 3 })],
    'blind.unanswered': [blind.unanswered({ names: ['Ana'], count: 1 }), blind.unanswered({ names: several, count: 3 })],
    'message.cut': message.cut,
    'turn.muted': [turn.muted({ names: ['Ana'], count: 1 }), turn.muted({ names: ['Ana', 'Beto', 'Caro'], count: 3 })],
    'turn.passed': turn.passed({ name: 'Ana' }),
    'turn.unanswered': turn.unanswered({ name: 'Ana' }),
    'turn.skipped': turn.skipped({ name: 'Ana' }),
    'turn.repo': turn.repo({ name: 'Ana' }),
    'turn.closing': turn.closing({ name: 'Ana' }),
    'turn.inactive': turn.inactive({ name: 'Ana', limit: '5 min' }),
    'turn.failed': turn.failed({ name: 'Ana' }),
    'turn.kept': turn.kept,
    'turn.internal': turn.internal({ name: 'Ana' }),
    'turn.retried': turn.retried({ name: 'Ana' }),
    'program.notStarted': program.notStarted({ program: 'Claude Code' }),
    'program.noWorkdir': program.noWorkdir({ folder: 'C:\\Salas\\sala' }),
    'program.missing': program.missing({ command: 'C:\\Salas\\claude.exe' }),
    'program.notOpened': program.notOpened({ command: 'C:\\Salas\\claude.exe', detail: 'EACCES' }),
    'program.noResult': program.noResult({ program: 'Claude Code', said: 'falló {todo}' }),
    'program.noResultCode': program.noResultCode({ program: 'Claude Code', code: '3' }),
    'program.failed': program.failed({ program: 'Codex', said: 'falló {todo}' }),
    'program.failedCode': program.failedCode({ program: 'Codex', code: '3' }),
    'program.claudeLoggedOut': program.claudeLoggedOut,
    'program.codexLoggedOut': program.codexLoggedOut,
    'repo.readable': repo.readable({ repo: 'C:\\Salas\\repo' }),
    'repo.unreadable': repo.unreadable,
    'repo.editor': repo.editor({ name: 'Ana' }),
    'repo.noEditor': repo.noEditor,
    'repo.reader': repo.reader({ name: 'Ana' }),
    'repo.noReader': repo.noReader({ name: 'Ana' }),
    'changes.applied': [changes.applied({ count: 1 }), changes.applied({ count: 3 })],
    'changes.appliedUncommitted': [changes.appliedUncommitted({ count: 1 }), changes.appliedUncommitted({ count: 3 })],
    'changes.editor.muted': changes.editor.muted({ name: 'Ana' }),
    'changes.editor.waits': changes.editor.waits({ name: 'Ana' }),
    'changes.editor.paused': changes.editor.paused({ name: 'Ana' }),
    'changes.editor.called': changes.editor.called({ name: 'Ana' }),
    'changes.discarded': changes.discarded,
    'changes.discardedFile': changes.discardedFile({ path: 'src/a.ts' }),
    'changes.lost': changes.lost,
    'changes.untidy': changes.untidy({ folder: 'C:\\Salas\\repo', ending: '.salas-1a2b3c4d.old' }),
    'changes.keptBoth': changes.keptBoth({ files: 'src/a.ts.salas-1a2b3c4d.old, b.ts.salas-1a2b3c4d.old' }),
    'document.edited': document.edited,
    'document.restored': document.restored({ version: 3 }),
    'document.imported': document.imported,
    'document.noLink': document.noLink({ file, kept }),
    'document.reappeared': document.reappeared({ file, kept }),
    'document.reappearedAside': document.reappearedAside({ file, aside, kept }),
    'document.unpublished': document.unpublished({ file, aside, kept }),
    'document.changedTwice': document.changedTwice({ file, aside }),
    'document.notPutBack': document.notPutBack({ file, aside }),
    'document.interrupted': document.interrupted({ file, aside, kept }),
    'commit.requested': commit.requested({ name: 'Ana', message: 'fix: un título\n\nY un cuerpo.' }),
    'commit.done': commit.done({ commit: '1a2b3c4', title: 'fix: un título' }),
    'commit.failed': commit.failed,
    'commit.left': commit.left,
    'commit.lost': commit.lost,
    'commit.unconfirmed': commit.unconfirmed,
    'commit.message': commit.message({ message: 'fix: un título\n\nY un cuerpo.' }),
    'commit.git': commit.git({ output: '"el lint no pasa\\n"' }),
    'commit.timedOut': commit.timedOut({ limit: '60 segundos' }),
    'commit.untracked': commit.untracked,
    'run.requested': run.requested({ name: 'Ana', command, reason: 'ver si anda' }),
    'run.rejected': run.rejected({ command }),
    'run.started': run.started({ command }),
    'run.passed': run.passed({ command, duration: '12 s' }),
    'run.failed': run.failed({ command, duration: '12 s', code: 3 }),
    'run.timeout': run.timeout({ command, limit: '10 min' }),
    'run.cut': run.cut({ command }),
    'run.lost': run.lost({ command }),
    'run.broken': run.broken({ command }),
    'run.gap': [run.gap({ count: 1 }), run.gap({ count: 500 })],
    'table.spokesperson': table.spokesperson({ name: 'Ana' }),
    'table.noSpokesperson': table.noSpokesperson,
    'table.dropped': [table.dropped({ count: 1 }), table.dropped({ count: 2 })],
    'table.declined': table.declined({ name: 'Ana' }),
    'table.declinedUnknown': table.declinedUnknown,
    'names.table': names.table({ room: 'Plan de obra' }),
    'names.link': names.link,
    'names.voice': names.voice,
    'names.remoteVoice': names.remoteVoice,
  };
}

test('cada frase del registro queda fija, entera, en español y en inglés', () => {
  assert.deepEqual(Object.keys(written('es')), phrasesIn(es.record), 'Una frase nueva del registro se suma acá, en los dos idiomas.');
  assert.deepEqual(written('es'), {
    'room.renamed': 'La sala «Una» ahora se llama «Otra».',
    'room.paused': 'Sala en pausa.',
    'room.resumed': 'Fin de la pausa.',
    'room.stopped': 'Sala detenida.',
    'room.limit': 'Los agentes llegaron al tope de la ronda: 6.',
    'rules.everyone': 'Cada mensaje tuyo convoca a todos por turnos, aunque menciones a alguien.',
    'rules.mentioned': 'Responde solo el mencionado.',
    'rules.uncapped': 'Sin tope: los agentes pueden seguir sin esperarte hasta que pauses, detengas o vuelvas a poner el tope.',
    'rules.capped': ['Volvió el tope: la sala te espera después de 1 mensaje de agentes.', 'Volvió el tope: la sala te espera después de 6 mensajes de agentes.'],
    'rules.tableAnswered': 'Con la ronda llena, los agentes igual responden a lo que baje de la mesa.',
    'rules.tableWaits': 'Con la ronda llena, los agentes esperan a que escribas para responder a lo que baje de la mesa.',
    'rules.max': 'El máximo de mensajes de agentes antes de esperarte pasó de 6 a 10.',
    'rules.maxForLater': 'El máximo de mensajes de agentes antes de esperarte pasó de 6 a 10, para cuando vuelvas a poner el tope.',
    'rules.full': 'Esta ronda ya llegó a ese número: el próximo agente espera a que escribas.',
    'rules.fullAfterBlind': 'Esta ronda ya llegó a ese número: cuando termine la ronda a ciegas, el próximo agente espera a que escribas.',
    'rules.freedPaused': 'Cuando reanudes, la sala sigue.',
    'rules.freed': 'La sala ya no espera que escribas.',
    'person.renamed': 'Ada ahora se llama Eva.',
    'agent.left': 'Ana salió de la sala.',
    'agent.removed': 'Ana queda fuera de la sala.',
    'agent.muted': 'Ana queda en silencio.',
    'agent.unmuted': 'Ana puede volver a hablar.',
    'agent.role': 'Rol de Ana: Revisa {todo}',
    'agent.noRole': 'Ana queda sin rol.',
    'ask.closed': ['El pedido de Ana está listo.', 'Los pedidos de Ana, Beto y Caro están listos.'],
    'ask.withdrawn': 'Ana retiró su pedido.',
    'blind.ended': 'Fin de la ronda a ciegas.',
    'blind.lost': 'Fin de la ronda a ciegas porque la app se cerró.',
    'blind.answered': ['No respondió nadie.', 'Respondió Ana.', 'Respondieron Ana, Beto y Caro.'],
    'blind.unanswered': ['Sin respuesta: Ana.', 'Sin respuesta: Ana, Beto y Caro.'],
    'message.cut': '(La app cortó este mensaje: era más largo de lo que entra en uno.)',
    'turn.muted': ['Ana está en silencio: no va a responder.', 'Ana, Beto y Caro están en silencio: no van a responder.'],
    'turn.passed': 'Ana pasó: no tiene nada que agregar.',
    'turn.unanswered': 'Ana terminó su turno sin responder.',
    'turn.skipped': 'Cortaste el turno de Ana.',
    'turn.repo': 'El turno de Ana se cortó porque cambió el acceso al repo. Si lo volvés a mencionar, sigue.',
    'turn.closing': 'El turno de Ana se interrumpió porque la app se cerró.',
    'turn.inactive': 'Corté el turno de Ana: pasó 5 min sin dar señales de vida. Si lo volvés a mencionar, retoma la charla.',
    'turn.failed': 'Ana no pudo responder.',
    'turn.kept': 'Lo que ya había editado quedó guardado.',
    'turn.internal': 'No se pudo completar el turno de Ana por un error interno.',
    'turn.retried': 'Reintento del turno de Ana.',
    'program.notStarted': 'No pude iniciar Claude Code.',
    'program.noWorkdir': 'Falta la carpeta de trabajo de la sala: C:\\Salas\\sala.',
    'program.missing': 'No existe el programa C:\\Salas\\claude.exe.',
    'program.notOpened': 'No se pudo abrir C:\\Salas\\claude.exe (EACCES).',
    'program.noResult': 'Claude Code terminó sin dar un resultado: falló {todo}',
    'program.noResultCode': 'Claude Code terminó sin dar un resultado: código de salida 3',
    'program.failed': 'Codex devolvió un error: falló {todo}',
    'program.failedCode': 'Codex devolvió un error: código de salida 3',
    'program.claudeLoggedOut': 'Claude Code no tiene la sesión iniciada: abrí una terminal, corré "claude" y usá /login.',
    'program.codexLoggedOut': 'Codex no tiene la sesión iniciada: abrí una terminal y corré "codex login".',
    'repo.readable': 'Los agentes pueden leer el repo C:\\Salas\\repo. A los que se conectaron por su cuenta les podés quitar la lectura.',
    'repo.unreadable': 'Los agentes ya no pueden leer el repo.',
    'repo.editor': 'Ana puede editar una copia del repo. Nada llega a tu carpeta hasta que lo apliques.',
    'repo.noEditor': 'Ningún agente puede editar el repo: quedó en solo lectura.',
    'repo.reader': 'Ana puede leer el repo.',
    'repo.noReader': 'Ana ya no puede leer el repo.',
    'changes.applied': ['Se aplicaron los cambios de 1 archivo en la carpeta del repo.', 'Se aplicaron los cambios de 3 archivos en la carpeta del repo.'],
    'changes.appliedUncommitted': [
      'Se aplicaron los cambios de 1 archivo en la carpeta del repo, sin commitear.',
      'Se aplicaron los cambios de 3 archivos en la carpeta del repo, sin commitear.',
    ],
    'changes.editor.muted': 'Ana está en silencio.',
    'changes.editor.waits': 'Para que Ana siga, escribile.',
    'changes.editor.paused': 'Ana sigue cuando reanudes la sala.',
    'changes.editor.called': 'Le toca a Ana.',
    'changes.discarded': 'Se descartaron los cambios del repo.',
    'changes.discardedFile': 'Se descartaron los cambios de src/a.ts.',
    'changes.lost': 'La app se cerró mientras aplicaba cambios del repo. Los deshizo y siguen pendientes en la pestaña Cambios.',
    'changes.untidy':
      'No pude terminar de ordenar C:\\Salas\\repo. Puede haber archivos terminados en .salas-1a2b3c4d.old con la versión anterior: no los borres. Se reintenta al reabrir la app.',
    'changes.keptBoth':
      'Otro programa cambió archivos mientras se aplicaban los cambios. Conservé las dos versiones; la apartada está en: src/a.ts.salas-1a2b3c4d.old, b.ts.salas-1a2b3c4d.old.',
    'document.edited': 'Edición desde la app',
    'document.restored': 'Vuelta a la versión 3',
    'document.imported': 'Cambios hechos en el archivo',
    'document.noLink':
      'La carpeta de la sala no permitió crear un enlace, así que Salas no puede actualizar documento.md sin riesgo de dejarlo a medias. La versión de Salas quedó en documento.md.salas-1a2b-3c4d5e6f.nuevo.',
    'document.reappeared': 'documento.md apareció de nuevo mientras Salas lo actualizaba. No se pisó: la versión de Salas quedó en documento.md.salas-1a2b-3c4d5e6f.nuevo.',
    'document.reappearedAside':
      'documento.md apareció de nuevo mientras Salas lo actualizaba. No se pisó: lo que tenía quedó en documento.md.salas-1a2b-3c4d5e6f.old y la versión de Salas en documento.md.salas-1a2b-3c4d5e6f.nuevo.',
    'document.unpublished':
      'La carpeta de la sala no permitió crear un enlace y documento.md quedó sin publicar: ahora no está. Lo que tenía quedó en documento.md.salas-1a2b-3c4d5e6f.old y la versión de Salas en documento.md.salas-1a2b-3c4d5e6f.nuevo.',
    'document.changedTwice': 'documento.md cambió dos veces mientras Salas lo actualizaba. Quedaron las dos versiones: la otra está en documento.md.salas-1a2b-3c4d5e6f.old.',
    'document.notPutBack':
      'La carpeta de la sala no permitió crear un enlace y Salas no pudo devolver documento.md a su lugar sin riesgo. Lo que tenía está en documento.md.salas-1a2b-3c4d5e6f.old.',
    'document.interrupted':
      'Salas se cerró mientras actualizaba documento.md y encontró otro archivo en su lugar. No se pisó nada: revisá documento.md.salas-1a2b-3c4d5e6f.old y documento.md.salas-1a2b-3c4d5e6f.nuevo.',
    'commit.requested': 'Ana propuso commitear los cambios con este mensaje:\n\nfix: un título\n\nY un cuerpo.',
    'commit.done': 'Se commiteó 1a2b3c4: “fix: un título”.',
    'commit.failed': 'No se commiteó.',
    'commit.left': 'Los cambios quedaron aplicados en tu carpeta, sin commitear.',
    'commit.lost': 'La app se cerró mientras commiteaba y el commit no está en la rama actual: revisá tu carpeta y la pestaña Cambios.',
    'commit.unconfirmed': 'No pude confirmar si el commit se hizo. Miralo con git log antes de commitear de nuevo.',
    'commit.message': 'El mensaje era: “fix: un título\n\nY un cuerpo.”.',
    'commit.git': 'Esto dijo Git (datos): "el lint no pasa\\n"',
    'commit.timedOut': 'Git no terminó en 60 segundos.',
    'commit.untracked': 'Los cambios eran de archivos que Git no seguía.',
    'run.requested': 'Ana pidió correr “npm test”: ver si anda',
    'run.rejected': 'Rechazaste correr “npm test”.',
    'run.started': 'Empezó a correr “npm test”.',
    'run.passed': '“npm test” terminó sin error en 12 s (código 0).',
    'run.failed': '“npm test” terminó con error en 12 s (código 3).',
    'run.timeout': 'Corté “npm test”: pasó 10 min sin terminar.',
    'run.cut': 'Cortaste “npm test”.',
    'run.lost': '“npm test” se interrumpió porque la app se cerró.',
    'run.broken': 'No se pudo preparar la copia del repo para correr “npm test”.',
    'run.gap': ['… (falta 1 carácter del medio) …', '… (faltan 500 caracteres del medio) …'],
    'table.spokesperson': 'Ana es el vocero: propone textos para la mesa. Nada sube sin que lo mandes vos.',
    'table.noSpokesperson': 'La sala no tiene vocero: a la mesa solo sube lo que escribís vos.',
    'table.dropped': ['La propuesta que estaba pendiente quedó descartada.', 'Las propuestas que estaban pendientes quedaron descartadas.'],
    'table.declined': 'Descartaste la propuesta de Ana para la mesa.',
    'table.declinedUnknown': 'Descartaste la propuesta de un agente para la mesa.',
    'names.table': 'Mesa de Plan de obra',
    'names.link': 'Mesa',
    'names.voice': 'Sala',
    'names.remoteVoice': 'Otra-sala',
  });
  assert.deepEqual(written('en'), {
    'room.renamed': 'The room “Una” is now called “Otra”.',
    'room.paused': 'Room paused.',
    'room.resumed': 'Room resumed.',
    'room.stopped': 'Room stopped.',
    'room.limit': "The agents reached the round's cap: 6.",
    'rules.everyone': 'Each of your messages gives every agent the floor, one after another, even if you mention one.',
    'rules.mentioned': 'Only agents that are mentioned answer.',
    'rules.uncapped': 'No cap: the agents can keep going without waiting for you until you pause, stop, or set the cap again.',
    'rules.capped': ['The cap is back: the room waits for you after 1 message from the agents.', 'The cap is back: the room waits for you after 6 messages from the agents.'],
    'rules.tableAnswered': 'With the round full, the agents still answer what comes down from the table.',
    'rules.tableWaits': 'With the round full, the agents wait for you to write before they answer what comes down from the table.',
    'rules.max': 'The maximum number of messages from the agents before they wait for you went from 6 to 10.',
    'rules.maxForLater': 'The maximum number of messages from the agents before they wait for you went from 6 to 10, for when you set the cap again.',
    'rules.full': 'This round has already reached that number: the next agent waits for you to write.',
    'rules.fullAfterBlind': 'This round has already reached that number: once the blind round is over, the next agent waits for you to write.',
    'rules.freedPaused': 'When you resume, the room continues.',
    'rules.freed': 'The room is no longer waiting for you to write.',
    'person.renamed': 'Ada is now called Eva.',
    'agent.left': 'Ana left the room.',
    'agent.removed': 'Ana was removed from the room.',
    'agent.muted': 'Ana is now muted.',
    'agent.unmuted': 'Ana is no longer muted.',
    'agent.role': "Ana's role: Revisa {todo}",
    'agent.noRole': 'Ana no longer has a role.',
    'ask.closed': ['The request from Ana is done.', 'The requests from Ana, Beto, and Caro are done.'],
    'ask.withdrawn': 'Ana withdrew its request.',
    'blind.ended': 'The blind round is over.',
    'blind.lost': 'The blind round ended because the app closed.',
    'blind.answered': ['No one answered.', 'Ana answered.', 'Ana, Beto, and Caro answered.'],
    'blind.unanswered': ['No answer from Ana.', 'No answer from Ana, Beto, and Caro.'],
    'message.cut': '(The app cut this message short: it was longer than one message can hold.)',
    'turn.muted': ["Ana is muted: it won't answer.", "Ana, Beto, and Caro are muted: they won't answer."],
    'turn.passed': 'Ana passed: nothing to add.',
    'turn.unanswered': 'Ana ended its turn without answering.',
    'turn.skipped': "You skipped Ana's turn.",
    'turn.repo': "Ana's turn was cut short because access to the repo changed. Mention the agent again and it continues.",
    'turn.closing': "Ana's turn was interrupted because the app closed.",
    'turn.inactive': "Ana's turn was cut short after 5 min with no sign of activity. Mention the agent again and it picks up the conversation.",
    'turn.failed': "Ana couldn't answer.",
    'turn.kept': 'The edits already made in this turn were saved.',
    'turn.internal': "Ana's turn couldn't be completed because of an internal error.",
    'turn.retried': "Retrying Ana's turn.",
    'program.notStarted': "Salas couldn't start Claude Code.",
    'program.noWorkdir': "The room's working folder is missing: C:\\Salas\\sala.",
    'program.missing': "The program C:\\Salas\\claude.exe doesn't exist.",
    'program.notOpened': "C:\\Salas\\claude.exe couldn't be opened (EACCES).",
    'program.noResult': 'Claude Code ended without giving a result: falló {todo}',
    'program.noResultCode': 'Claude Code ended without giving a result: exit code 3',
    'program.failed': 'Codex returned an error: falló {todo}',
    'program.failedCode': 'Codex returned an error: exit code 3',
    'program.claudeLoggedOut': 'You aren\'t signed in to Claude Code: open a terminal, run "claude" and use /login.',
    'program.codexLoggedOut': 'You aren\'t signed in to Codex: open a terminal and run "codex login".',
    'repo.readable': 'The agents can read the repo C:\\Salas\\repo. You can stop the ones connected on their own from reading it.',
    'repo.unreadable': 'The agents can no longer read the repo.',
    'repo.editor': 'Ana can edit a copy of the repo. Nothing reaches your folder until you apply it.',
    'repo.noEditor': 'No agent can edit the repo: it is now read-only.',
    'repo.reader': 'Ana can read the repo.',
    'repo.noReader': 'Ana can no longer read the repo.',
    'changes.applied': ['The changes to 1 file were applied to the repo folder.', 'The changes to 3 files were applied to the repo folder.'],
    'changes.appliedUncommitted': [
      'The changes to 1 file were applied to the repo folder, without committing.',
      'The changes to 3 files were applied to the repo folder, without committing.',
    ],
    'changes.editor.muted': 'Ana is muted.',
    'changes.editor.waits': 'Write to Ana so it can keep going.',
    'changes.editor.paused': 'Ana keeps going when you resume the room.',
    'changes.editor.called': "It's Ana's turn.",
    'changes.discarded': 'The changes to the repo were discarded.',
    'changes.discardedFile': 'The changes to src/a.ts were discarded.',
    'changes.lost': "The app closed while it was applying changes to the repo. It undid them, and they're still pending in the Changes tab.",
    'changes.untidy':
      "Salas couldn't finish tidying up C:\\Salas\\repo. There may be files ending in .salas-1a2b3c4d.old with the previous version: don't delete them. It tries again when the app is reopened.",
    'changes.keptBoth':
      'Another program changed files while the changes were being applied. Both versions were kept; what was set aside is in: src/a.ts.salas-1a2b3c4d.old, b.ts.salas-1a2b3c4d.old.',
    'document.edited': 'Edited in the app',
    'document.restored': 'Back to version 3',
    'document.imported': 'Changes made in the file',
    'document.noLink':
      "The room's folder didn't allow creating a link, so Salas can't update documento.md without the risk of leaving it half-written. Salas's version was left in documento.md.salas-1a2b-3c4d5e6f.nuevo.",
    'document.reappeared': "documento.md appeared again while Salas was updating it. It wasn't overwritten: Salas's version was left in documento.md.salas-1a2b-3c4d5e6f.nuevo.",
    'document.reappearedAside':
      "documento.md appeared again while Salas was updating it. It wasn't overwritten: what it had was left in documento.md.salas-1a2b-3c4d5e6f.old and Salas's version in documento.md.salas-1a2b-3c4d5e6f.nuevo.",
    'document.unpublished':
      "The room's folder didn't allow creating a link and documento.md was left unpublished: it isn't there now. What it had was left in documento.md.salas-1a2b-3c4d5e6f.old and Salas's version in documento.md.salas-1a2b-3c4d5e6f.nuevo.",
    'document.changedTwice': 'documento.md changed twice while Salas was updating it. Both versions were kept: the other one is in documento.md.salas-1a2b-3c4d5e6f.old.',
    'document.notPutBack':
      "The room's folder didn't allow creating a link and Salas couldn't safely put documento.md back in its place. What it had is in documento.md.salas-1a2b-3c4d5e6f.old.",
    'document.interrupted':
      'Salas closed while it was updating documento.md and found another file in its place. Nothing was overwritten: check documento.md.salas-1a2b-3c4d5e6f.old and documento.md.salas-1a2b-3c4d5e6f.nuevo.',
    'commit.requested': 'Ana proposed committing the changes with this message:\n\nfix: un título\n\nY un cuerpo.',
    'commit.done': 'Committed 1a2b3c4: “fix: un título”.',
    'commit.failed': "The commit wasn't made.",
    'commit.left': 'The changes are still applied in your folder, uncommitted.',
    'commit.lost': "The app closed while it was committing, and the commit isn't on the current branch: check your folder and the Changes tab.",
    'commit.unconfirmed': "Salas couldn't confirm whether the commit was made. Check with git log before committing again.",
    'commit.message': 'The message was: “fix: un título\n\nY un cuerpo.”.',
    'commit.git': 'This is what Git said (data): "el lint no pasa\\n"',
    'commit.timedOut': "Git didn't finish in 60 segundos.",
    'commit.untracked': "The changes were to files that Git wasn't tracking.",
    'run.requested': 'Ana asked to run “npm test”: ver si anda',
    'run.rejected': 'You rejected running “npm test”.',
    'run.started': '“npm test” started running.',
    'run.passed': '“npm test” finished without an error in 12 s (exit code 0).',
    'run.failed': '“npm test” finished with an error in 12 s (exit code 3).',
    'run.timeout': '“npm test” was stopped: it ran for 10 min without finishing.',
    'run.cut': 'You stopped “npm test”.',
    'run.lost': '“npm test” was interrupted because the app closed.',
    'run.broken': "The copy of the repo for running “npm test” couldn't be prepared.",
    'run.gap': ['… (1 character missing from the middle) …', '… (500 characters missing from the middle) …'],
    'table.spokesperson': 'Ana is the spokesperson: it proposes messages for the table. Nothing goes up unless you send it.',
    'table.noSpokesperson': 'The room has no spokesperson: only what you write goes up to the table.',
    'table.dropped': ['The pending proposal was discarded.', 'The pending proposals were discarded.'],
    'table.declined': "You discarded Ana's proposal for the table.",
    'table.declinedUnknown': "You discarded an agent's proposal for the table.",
    'names.table': 'Plan de obra table',
    'names.link': 'Table',
    'names.voice': 'Room',
    'names.remoteVoice': 'Other-room',
  });
});

test('los nombres de participante que pone Salas valen como nombre en cada idioma, y dejan lugar para un sufijo', () => {
  for (const language of ['es', 'en'] as const) {
    const { link, voice, remoteVoice } = textsOf(language).record.names;
    for (const name of [link, voice, remoteVoice]) assert.match(name, /^[\p{L}\p{N}_-]{1,29}$/u, language);
  }
});

test('un pase dice lo mismo en el registro que en el aviso con que la pantalla junta varios seguidos', () => {
  for (const language of ['es', 'en'] as const) {
    const { record, chat } = textsOf(language);
    assert.equal(chat.notices.passed({ names: ['Ana'], count: 1 }), record.turn.passed({ name: 'Ana' }), language);
  }
});

test('las oraciones de un aviso van una detrás de otra, y la que falta no deja su espacio', () => {
  assert.equal(sentences('Uno.'), 'Uno.');
  assert.equal(sentences('Uno.', 'Dos.', 'Tres.'), 'Uno. Dos. Tres.');
  assert.equal(sentences('Uno.', false, undefined, '', 'Dos.'), 'Uno. Dos.');
});

test('lo que el registro escribe fuera de una frase sale en el idioma de la instalación, con los números de la única región', (t) => {
  t.after(() => setLanguage('es'));
  const shown = () => [formats().seconds(1), formats().seconds(12), formats().minutes(1.5), formats().minutes(10), formats().number(200_000)];
  assert.equal(formats(), recordFormats, 'En español son los mismos formatos que usa lo que todavía no pasó.');
  assert.deepEqual(shown(), ['1 segundo', '12 segundos', '1,5 minutos', '10 minutos', '200.000']);
  setLanguage('en');
  assert.deepEqual(shown(), ['1 second', '12 seconds', '1.5 minutes', '10 minutes', '200.000']);
});

test('el texto de un aviso con dato sale de sus datos, en el idioma de la instalación', (t) => {
  t.after(() => setLanguage('es'));
  const notices: RecordNotice[] = [
    { code: 'turn_passed', name: 'Ana' },
    { code: 'turn_unanswered', name: 'Ana' },
    { code: 'commit_requested', name: 'Ana', message: 'fix: un título' },
  ];
  assert.deepEqual(notices.map(recordText), [
    'Ana pasó: no tiene nada que agregar.',
    'Ana terminó su turno sin responder.',
    'Ana propuso commitear los cambios con este mensaje:\n\nfix: un título',
  ]);
  setLanguage('en');
  assert.deepEqual(notices.map(recordText), [
    'Ana passed: nothing to add.',
    'Ana ended its turn without answering.',
    'Ana proposed committing the changes with this message:\n\nfix: un título',
  ]);
});
