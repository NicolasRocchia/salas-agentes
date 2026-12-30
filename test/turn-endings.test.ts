import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setLanguage, type InstallLanguage } from '../src/shared/texts/index.ts';
import { onEnd, openRooms, tempDir, until } from './helpers.ts';
import { setUp } from './moderator-setup.ts';

type Told = [type: string, body: string];

async function endings(t: TestContext): Promise<Told[]> {
  const { app, room, rooms, moderator, adapter, addAgent, say, ended } = await setUp(t);
  t.mock.method(console, 'error', () => {});
  addAgent('Ana');
  const beto = addAgent('Beto');
  const caro = addAgent('Caro');
  let turns = 0;
  let notes = 0;
  let waiting = 0;
  const edit = (turn: Parameters<(typeof adapter.scripts)[number]>[0]) => turn.call('doc_patch', { section: `Nota ${++notes}`, content: 'a', reason: 'Una nota' });
  const waitsForCut = (edits: boolean) =>
    adapter.scripts.push(async (turn) => {
      if (edits) await edit(turn);
      adapter.beat = null;
      waiting++;
      await turn.aborted();
      return { ok: false, exitCode: null };
    });
  const mention = async (cut?: () => unknown) => {
    const before = waiting;
    say('@Ana seguí');
    if (cut) {
      await until(() => waiting === before + 1);
      cut();
    }
    await ended(++turns);
  };

  for (const edits of [false, true]) {
    waitsForCut(edits);
    await mention(() => moderator.cutTurn(room.id, rooms.find(room.id).turn!.id));
    waitsForCut(edits);
    await mention(() => moderator.setRepo(room.id, edits ? null : tempDir(t)));
    adapter.inactivityTimeoutMs = 150;
    adapter.beat = 20;
    waitsForCut(edits);
    await mention();
    adapter.inactivityTimeoutMs = 60_000;
    adapter.scripts.push(async (turn) => {
      if (edits) await edit(turn);
      return { ok: false, error: 'Sin conexión.', exitCode: 1 };
    });
    await mention();
  }
  for (const edits of [false, true]) {
    adapter.scripts.push(async (turn) => {
      if (edits) await edit(turn);
      return { ok: false, exitCode: 1 };
    });
    await mention();
  }
  adapter.scripts.push(async () => {
    throw new Error('roto');
  });
  await mention();
  adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
  await mention();
  adapter.scripts.push(async () => {});
  await mention();
  const notices = () => rooms.eventsSince(room.id, 0).filter(({ type }) => type === 'notice').length;
  moderator.setMuted(room.id, beto, true);
  say('@Beto hola');
  await until(() => notices() === 1);
  moderator.setMuted(room.id, caro, true);
  say('@Beto y @Caro hola');
  await until(() => notices() === 2);
  waitsForCut(true);
  const before = waiting;
  say('@Ana lo último');
  await until(() => waiting === before + 1);
  await app.close();

  return rooms
    .eventsSince(room.id, 0)
    .filter(({ type, body }) => ['turn_end', 'error', 'notice'].includes(type) && body !== null)
    .map(({ type, body }): Told => [type, body!]);
}

const withEdits = (cuts: Told[], kept: string): Told[] => cuts.map(([type, body]) => [type, `${body} ${kept}`]);

test('cada final de turno deja su aviso entero, y dice si lo que el agente ya había editado quedó guardado; una falla sin explicación deja solo su oración', async (t) => {
  const cuts: Told[] = [
    ['turn_end', 'Cortaste el turno de Ana.'],
    ['turn_end', 'El turno de Ana se cortó porque cambió el acceso al repo. Si lo volvés a mencionar, sigue.'],
    ['error', 'Corté el turno de Ana: pasó 0 minutos sin dar señales de vida. Si lo volvés a mencionar, retoma la charla.'],
    ['error', 'Ana no pudo responder. Sin conexión.'],
  ];
  assert.deepEqual(await endings(t), [
    ...cuts,
    ...withEdits(cuts, 'Lo que ya había editado quedó guardado.'),
    ['error', 'Ana no pudo responder.'],
    ['error', 'Ana no pudo responder. Lo que ya había editado quedó guardado.'],
    ['error', 'No se pudo completar el turno de Ana por un error interno.'],
    ['turn_end', 'Ana pasó: no tiene nada que agregar.'],
    ['turn_end', 'Ana terminó su turno sin responder.'],
    ['notice', 'Beto está en silencio: no va a responder.'],
    ['notice', 'Beto y Caro están en silencio: no van a responder.'],
    ['turn_end', 'El turno de Ana se interrumpió porque la app se cerró. Lo que ya había editado quedó guardado.'],
  ]);
});

test('con la instalación en inglés, cada final de turno queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const cuts: Told[] = [
    ['turn_end', "You skipped Ana's turn."],
    ['turn_end', "Ana's turn was cut short because access to the repo changed. Mention the agent again and it continues."],
    ['error', "Ana's turn was cut short after 0 minutes with no sign of activity. Mention the agent again and it picks up the conversation."],
    ['error', "Ana couldn't answer. Sin conexión."],
  ];
  assert.deepEqual(await endings(t), [
    ...cuts,
    ...withEdits(cuts, 'The edits already made in this turn were saved.'),
    ['error', "Ana couldn't answer."],
    ['error', "Ana couldn't answer. The edits already made in this turn were saved."],
    ['error', "Ana's turn couldn't be completed because of an internal error."],
    ['turn_end', 'Ana passed: nothing to add.'],
    ['turn_end', 'Ana ended its turn without answering.'],
    ['notice', "Beto is muted: it won't answer."],
    ['notice', "Beto and Caro are muted: they won't answer."],
    ['turn_end', "Ana's turn was interrupted because the app closed. The edits already made in this turn were saved."],
  ]);
});

test('un turno que quedó abierto por una caída se cierra al arrancar con el aviso de la app que se cerró, en el idioma de la instalación', (t) => {
  t.after(() => setLanguage('es'));
  const closed = (language: InstallLanguage) => {
    setLanguage(language);
    const dir = tempDir(t);
    const first = openRooms(dir);
    const room = first.rooms.create('Pruebas');
    const ana = first.agents.ensureManaged('Ana', 'claude-code', 'haiku');
    first.rooms.join(room.id, ana);
    first.rooms.startTurn(room.id, ana);
    first.db.close();
    const { db, rooms } = openRooms(dir);
    onEnd(t, () => db.close());
    rooms.closeLostTurns();
    return rooms.eventsSince(room.id, 0).filter(({ type }) => type === 'turn_end').map(({ body }) => body);
  };
  assert.deepEqual(closed('es'), ['El turno de Ana se interrumpió porque la app se cerró.']);
  assert.deepEqual(closed('en'), ["Ana's turn was interrupted because the app closed."]);
});
