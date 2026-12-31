import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { withinLimit } from '../src/server/rooms.ts';
import { setLanguage, type InstallLanguage } from '../src/shared/texts/index.ts';
import { MAX_MESSAGE_CHARS } from '../src/shared/types.ts';
import { onEnd, openRooms, tempDir, until } from './helpers.ts';
import { setUp } from './moderator-setup.ts';

type Told = [type: string, body: string];

const KINDS = ['notice', 'leave', 'ask_done', 'pause', 'resume', 'stop', 'retry', 'mute', 'unmute', 'role'];

const CUT = {
  es: '\n\n(La app cortó este mensaje: era más largo de lo que entra en uno.)',
  en: '\n\n(The app cut this message short: it was longer than one message can hold.)',
};

async function told(t: TestContext): Promise<{ record: Told[]; cut: { length: number; ending: string } }> {
  const { app, host, origin, agents, rooms, room, moderator, adapter, addAgent, say, ended, events } = await setUp(t);
  const ana = addAgent('Ana');
  addAgent('Beto');
  const caro = addAgent('Caro');
  const external = agents.idByToken(agents.create('Externo').token)!;
  rooms.join(room.id, external);
  let turns = 0;
  const mention = async (body: string, answering = 1) => {
    say(body);
    await ended((turns += answering));
  };
  const asks = () => adapter.scripts.push(async (turn) => void (await turn.call('send', { body: 'Necesito algo.', ask: 'Elegir A o B' })));
  const open = () => rooms.find(room.id).asks.map(({ seq }) => seq);
  const passes = () => adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
  const blind = async () => {
    const before = events('notice').length;
    rooms.postMessage({ roomId: room.id, author: 'human', body: '@Ana y @Beto opinen', blind: true, clientId: crypto.randomUUID() });
    await ended((turns += 2));
    await until(() => events('notice').length === before + 1);
  };

  rooms.rename(room.id, 'Otra');
  await app.inject({ method: 'PUT', url: '/api/me', headers: { host, origin }, payload: { name: 'Ada' } });
  rooms.leave(room.id, external, external);
  moderator.removeAgent(room.id, caro);
  moderator.setMuted(room.id, ana, true);
  moderator.setMuted(room.id, ana, false);
  rooms.setRole(room.id, ana, 'Revisá "todo"');
  rooms.setRole(room.id, ana, null);

  asks();
  await mention('@Ana hola');
  rooms.closeAsks(room.id, open());
  asks();
  asks();
  await mention('@Ana y @Beto hola', 2);
  rooms.closeAsks(room.id, open());
  asks();
  await mention('@Ana otra vez');
  rooms.withdrawAsk(room.id, ana, open()[0]!);

  await blind();
  passes();
  await blind();
  passes();
  passes();
  await blind();

  adapter.scripts.push(async () => ({ ok: false, error: 'Sin conexión.', exitCode: 1 }));
  await mention('@Ana seguí');
  rooms.retryTurn(room.id, events('error')[0]!.turn!.id);
  await ended(++turns);

  adapter.scripts.push(async () => ({ finalText: 'x'.repeat(MAX_MESSAGE_CHARS + 1) }));
  await mention('@Ana contá todo');
  const long = events('message').find(({ unsent }) => unsent)!.body!;

  rooms.setPaused(room.id, true);
  rooms.setPaused(room.id, false);
  moderator.stop(room.id);

  return {
    record: rooms.eventsSince(room.id, 0).filter(({ type }) => KINDS.includes(type)).map(({ type, body }): Told => [type, body!]),
    cut: { length: long.length, ending: long.replace(/^x+/, '') },
  };
}

test('cada aviso de lo que pasa en la charla queda entero en el registro', async (t) => {
  const { record, cut } = await told(t);
  assert.deepEqual(record, [
    ['notice', 'La sala «Pruebas» ahora se llama «Otra».'],
    ['notice', 'Nico ahora se llama Ada.'],
    ['leave', 'Externo salió de la sala.'],
    ['leave', 'Caro queda fuera de la sala.'],
    ['mute', 'Ana queda en silencio.'],
    ['unmute', 'Ana puede volver a hablar.'],
    ['role', 'Rol de Ana: Revisá "todo"'],
    ['role', 'Ana queda sin rol.'],
    ['ask_done', 'El pedido de Ana está listo.'],
    ['ask_done', 'Los pedidos de Ana y Beto están listos.'],
    ['ask_done', 'Ana retiró su pedido.'],
    ['notice', 'Fin de la ronda a ciegas. Respondieron Ana y Beto.'],
    ['notice', 'Fin de la ronda a ciegas. Respondió Beto. Sin respuesta: Ana.'],
    ['notice', 'Fin de la ronda a ciegas. No respondió nadie.'],
    ['retry', 'Reintento del turno de Ana.'],
    ['pause', 'Sala en pausa.'],
    ['resume', 'Fin de la pausa.'],
    ['stop', 'Sala detenida.'],
  ]);
  assert.deepEqual(cut, { length: MAX_MESSAGE_CHARS, ending: CUT.es });
});

test('con la instalación en inglés, cada aviso de lo que pasa en la charla queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const { record, cut } = await told(t);
  assert.deepEqual(record, [
    ['notice', 'The room “Pruebas” is now called “Otra”.'],
    ['notice', 'Nico is now called Ada.'],
    ['leave', 'Externo left the room.'],
    ['leave', 'Caro was removed from the room.'],
    ['mute', 'Ana is now muted.'],
    ['unmute', 'Ana is no longer muted.'],
    ['role', 'Ana\'s role: Revisá "todo"'],
    ['role', 'Ana no longer has a role.'],
    ['ask_done', 'The request from Ana is done.'],
    ['ask_done', 'The requests from Ana and Beto are done.'],
    ['ask_done', 'Ana withdrew its request.'],
    ['notice', 'The blind round is over. Ana and Beto answered.'],
    ['notice', 'The blind round is over. Beto answered. No answer from Ana.'],
    ['notice', 'The blind round is over. No one answered.'],
    ['retry', "Retrying Ana's turn."],
    ['pause', 'Room paused.'],
    ['resume', 'Room resumed.'],
    ['stop', 'Room stopped.'],
  ]);
  assert.deepEqual(cut, { length: MAX_MESSAGE_CHARS, ending: CUT.en });
});

for (const language of ['es', 'en'] as const) {
  test(`el corte de un mensaje largo no deja una mención a medias, con el acento junto o aparte, ni parte un carácter visible (${language})`, (t) => {
    t.after(() => setLanguage('es'));
    setLanguage(language);
    const note = CUT[language];
    const room = MAX_MESSAGE_CHARS - note.length;
    const kept = (lead: number, tail: string) => {
      const cut = withinLimit('x'.repeat(lead) + tail + 'y'.repeat(100));
      assert.ok(cut.endsWith(note) && cut.length <= MAX_MESSAGE_CHARS);
      return cut.slice(lead, -note.length);
    };
    assert.equal(kept(room - 5, '@JoséLargo, seguí vos.'), '');
    assert.equal(kept(room - 6, '@Jose\u0301Largo, seguí vos.'), '');
    assert.equal(kept(room - 7, '@Jose\u0301Largo, seguí vos.'), '');
    assert.equal(kept(room - 9, 'Jose\u0301 @Ana'), 'Jose\u0301 ');
    assert.equal(kept(room - 1, '😀'), '');
    assert.equal(kept(room - 2, '😀'), '😀');
    assert.equal(kept(room - 3, '@a😀'), '');
    assert.equal(kept(room - 2, '🇦🇷'), '');
    assert.equal(kept(room - 4, '🇦🇷'), '🇦🇷');
    assert.equal(kept(room - 2, '👍🏽'), '');
    assert.equal(kept(room - 3, '👩\u200d👧'), '');
    assert.equal(kept(room - 2, 'ae\u0301'), 'a');
  });
}

function reopened(t: TestContext, language: InstallLanguage, stored: string | null): string[] {
  setLanguage(language);
  const dir = tempDir(t);
  const first = openRooms(dir);
  const { id } = first.rooms.create('Pruebas');
  const ana = first.agents.ensureManaged('Ana', 'claude-code', 'haiku');
  first.rooms.join(id, ana);
  first.rooms.join(id, first.agents.ensureManaged('Beto', 'claude-code', 'haiku'));
  first.rooms.postMessage({ roomId: id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
  const turn = first.rooms.startTurn(id, ana);
  first.rooms.answerTurn(turn, { body: 'Que sí.' });
  first.rooms.finishTurn(turn, { markRead: true, details: {} });
  if (stored) {
    first.db
      .prepare('INSERT INTO events (room_id, type, author, body, meta, created_at) VALUES (?, ?, ?, ?, NULL, ?)')
      .run(id, 'notice', 'system', stored, new Date().toISOString());
  }
  first.db.close();
  const { db, rooms } = openRooms(dir);
  onEnd(t, () => db.close());
  rooms.closeLostTurns();
  rooms.closeLostBlindRounds();
  return rooms.eventsSince(id, 0).filter(({ type }) => type === 'notice').map(({ body }) => body!);
}

test('una ronda a ciegas que quedó abierta por una caída se cierra al arrancar, en el idioma de la instalación', (t) => {
  t.after(() => setLanguage('es'));
  assert.deepEqual(reopened(t, 'es', null), ['Fin de la ronda a ciegas porque la app se cerró. Respondió Ana.']);
  assert.deepEqual(reopened(t, 'en', null), ['The blind round ended because the app closed. Ana answered.']);
});

test('un aviso de fin guardado en español antes de llevar su dato vale igual con la instalación en inglés', (t) => {
  t.after(() => setLanguage('es'));
  const stored = 'Fin de la ronda a ciegas. Respondió Ana.';
  assert.deepEqual(reopened(t, 'en', stored), [stored]);
});
