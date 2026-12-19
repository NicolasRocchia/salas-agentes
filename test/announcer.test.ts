import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { plainText, watchRooms, type Announcement } from '../src/desktop/announcer.ts';
import { onEnd, until } from './helpers.ts';
import { setUp as setUpRoom } from './moderator-setup.ts';

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  started.addAgent('Ana');
  started.addAgent('Beto', undefined, 'codex');
  const announced: Announcement[] = [];
  const stop = watchRooms(started.rooms, (announcement) => announced.push(announcement));
  onEnd(t, stop);
  const joinExternal = (name: string) => {
    const id = started.agents.idByToken(started.agents.create(name).token)!;
    started.rooms.join(started.room.id, id);
    return (body: string, ask?: string) =>
      started.rooms.postMessage({ roomId: started.room.id, author: id, body, ...(ask && { ask }) });
  };
  return { ...started, announced, stop, joinExternal };
}

test('avisa una sola vez, cuando termina el último agente de la charla', async (t) => {
  const { adapter, codex, room, say, ended, announced } = await setUp(t);
  adapter.scripts.push(async (turn) => void (await turn.say('@Beto seguí vos')));
  codex.scripts.push(async (turn) => void (await turn.say('x'.repeat(300))));
  say('@Ana empezá');
  await ended(2);
  await until(() => announced.length > 0);
  await tick();
  assert.deepEqual(announced, [
    { roomId: room.id, replaces: room.id, needsPerson: false, title: 'Pruebas', body: `Beto: ${'x'.repeat(194)}…` },
  ]);
});

test('avisa los errores y el tope de mensajes', async (t) => {
  const { adapter, say, setRule, announced } = await setUp(t);
  adapter.scripts.push(async () => ({ ok: false, error: 'Sin sesión.' }));
  say('@Ana hola');
  await until(() => announced.length === 1);
  assert.match(announced[0]!.body, /Ana no pudo responder\. Sin sesión/);

  setRule('maxAgentMessagesPerRound', 1);
  adapter.scripts.push(async (turn) => void (await turn.say('@Beto seguí')));
  say('@Ana otra vez');
  await until(() => announced.length === 2);
  assert.match(announced[1]!.title, /llegó al tope/);
});

test('no avisa si el usuario detuvo la sala ni al cerrar la app', async (t) => {
  const { adapter, room, moderator, say, ended, announced, stop } = await setUp(t);
  for (const end of [() => moderator.stop(room.id), stop]) {
    const turns = adapter.turns.length;
    adapter.scripts.push((turn) => turn.aborted());
    say('@Ana hola');
    await until(() => adapter.turns.length > turns);
    end();
  }
  moderator.stop(room.id);
  await ended(2);
  await tick();
  assert.deepEqual(announced, []);
});

test('un agente por su cuenta avisa una vez por mensaje de la persona, y solo si lo nombró', async (t) => {
  const { db, room, say, joinExternal, announced } = await setUp(t);
  db.prepare(`UPDATE rooms SET rules = json_set(rules, '$.responders', 'all') WHERE id = ?`).run(room.id);
  const vigia = joinExternal('Vigia');
  const visual = joinExternal('Visual');
  say('@Vigia revisá esto');
  vigia('**Empecé**: miro `rooms.ts`');
  vigia('Terminé');
  visual('Yo también lo miré');
  const first = { roomId: room.id, replaces: room.id, needsPerson: false, title: 'Vigia escribió', body: 'Pruebas\nEmpecé: miro rooms.ts' };
  assert.deepEqual(announced, [first]);

  say('@Vigia otra cosa');
  vigia('Voy');
  assert.deepEqual(announced, [first, { ...first, body: 'Pruebas\nVoy' }]);
});

test('después de reabrir la app, avisa la respuesta que todavía se esperaba', async (t) => {
  const { rooms, say, joinExternal, announced, stop } = await setUp(t);
  const vigia = joinExternal('Vigia');
  const visual = joinExternal('Visual');
  say('@Vigia y @Visual, revisen');
  vigia('Listo');
  stop();
  announced.length = 0;
  onEnd(t, watchRooms(rooms, (announcement) => announced.push(announcement)));
  vigia('Agrego algo');
  visual('También listo');
  assert.deepEqual(announced.map(({ title }) => title), ['Visual escribió']);
});

test('el tope se avisa aunque el último mensaje traiga un pedido', async (t) => {
  const { adapter, say, setRule, announced } = await setUp(t);
  setRule('maxAgentMessagesPerRound', 1);
  adapter.scripts.push(async (turn) => void (await turn.call('send', { body: '@Beto seguí', ask: 'Elegir A o B' })));
  say('@Ana hola');
  await until(() => announced.length === 2);
  assert.deepEqual(announced.map(({ title }) => title), ['Ana te pide algo', 'Pruebas: llegó al tope de mensajes']);
});

test('el tope se avisa una sola vez en una sala donde solo escriben externos', async (t) => {
  const { say, setRule, joinExternal, announced } = await setUp(t);
  const vigia = joinExternal('Vigia');
  setRule('maxAgentMessagesPerRound', 1);
  say('@Vigia seguí');
  vigia('Primero', 'Elegir A o B');
  assert.throws(() => vigia('Segundo'), /tope/);
  assert.throws(() => vigia('Tercero'), /tope/);
  await tick();
  assert.deepEqual(announced.map(({ title, body }) => [title, body]), [
    ['Vigia te pide algo', 'Elegir A o B\nPruebas'],
    ['Pruebas: llegó al tope de mensajes', 'Los agentes llegaron al tope de la ronda: 1.'],
  ]);
});

test('un pedido avisa aparte, sin el aviso común del mismo mensaje', async (t) => {
  const { adapter, room, say, ended, joinExternal, announced } = await setUp(t);
  const vigia = joinExternal('Vigia');
  say('@Vigia y @Ana, una cosa');
  vigia('Necesito que elijas.', 'Elegir A o B');
  adapter.scripts.push(async (turn) => void (await turn.call('send', { body: 'Falta tu OK.', ask: 'Aprobar el plan' })));
  say('@Ana seguí');
  await ended(1);
  await tick();
  await tick();
  assert.deepEqual(
    announced.map(({ title, body, needsPerson }) => ({ title, body, needsPerson })),
    [
      { title: 'Vigia te pide algo', body: 'Elegir A o B\nPruebas', needsPerson: true },
      { title: 'Ana te pide algo', body: 'Aprobar el plan\nPruebas', needsPerson: true },
    ],
  );
  assert.equal(new Set([room.id, ...announced.map(({ replaces }) => replaces)]).size, 3);
});

test('la respuesta que sigue a un permiso avisa al terminar', async (t) => {
  const { adapter, rooms, room, say, announced } = await setUp(t);
  const ana = rooms.find(room.id).participants.find(({ name }) => name === 'Ana')!.id;
  adapter.scripts.push(async (turn) => {
    rooms.change(room.id, () => ({ type: 'run_request', author: ana, body: 'Ana pidió correr “npm test”', details: { command: 'npm test' } }));
    await turn.say('Mientras, terminé el resumen.');
  });
  say('@Ana seguí');
  await until(() => announced.length === 2);
  assert.deepEqual(announced.map(({ title, body }) => [title, body]), [
    ['Ana pide permiso para correr un comando', 'Pruebas'],
    ['Pruebas', 'Ana: Mientras, terminé el resumen.'],
  ]);
});

test('en una ronda a ciegas el aviso no adelanta el pedido', async (t) => {
  const { adapter, rooms, room, ended, announced } = await setUp(t);
  adapter.scripts.push(async (turn) => void (await turn.call('send', { body: 'Mi idea', ask: 'Elegir la mía' })));
  rooms.postMessage({ roomId: room.id, author: 'human', body: '@Ana y @Beto opinen', blind: true });
  await ended(2);
  await until(() => announced.length === 2);
  assert.deepEqual([announced[0]!.title, announced[0]!.body], ['Ana te pide algo', 'Pruebas']);
});

test('saca los signos de Markdown sin tocar los nombres del código', () => {
  assert.equal(plainText('## Listo\n\n- **Uno:** mirá [el plan](https://ejemplo.invalid)\n> `repo_run_result` y 2 * 3 * 4'), 'Listo Uno: mirá el plan repo_run_result y 2 * 3 * 4');
  assert.equal(plainText('```ts\nconst a = 1;\n```'), 'const a = 1;');
  assert.ok(plainText('**'.repeat(50_000)).length <= 2_000);
});
