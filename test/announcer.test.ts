import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { watchRooms, type Announcement } from '../src/desktop/announcer.ts';
import { onEnd, until } from './helpers.ts';
import { setUp as setUpRoom } from './moderator-setup.ts';

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  started.addAgent('Ana');
  started.addAgent('Beto', undefined, 'codex');
  const announced: Announcement[] = [];
  const stop = watchRooms(started.rooms, (announcement) => announced.push(announcement));
  onEnd(t, stop);
  return { ...started, announced, stop };
}

test('avisa una sola vez, cuando termina el último agente de la charla', async (t) => {
  const { adapter, codex, room, say, ended, announced } = await setUp(t);
  adapter.scripts.push(async (turn) => void (await turn.say('@Beto seguí vos')));
  codex.scripts.push(async (turn) => void (await turn.say('x'.repeat(300))));
  say('@Ana empezá');
  await ended(2);
  await until(() => announced.length > 0);
  await tick();
  assert.deepEqual(announced, [{ roomId: room.id, title: 'Pruebas', body: `Beto: ${'x'.repeat(194)}…` }]);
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
