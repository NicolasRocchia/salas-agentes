import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { onEnd, openRooms, tempDir } from './helpers.ts';

function openRoom(t: TestContext) {
  const dir = tempDir(t);
  let opened = openRooms(dir);
  onEnd(t, () => opened.db.close());
  const room = opened.rooms.create('Espera');
  const managed = ['Ana', 'Beto'].map((name) => opened.agents.ensureManaged(name, 'claude-code', 'haiku'));
  const external = opened.agents.idByToken(opened.agents.create('Externo').token)!;
  for (const id of [...managed, external]) opened.rooms.join(room.id, id);
  opened.rooms.setRules(room.id, { responders: 'mentioned' });
  const read = () => opened.rooms.readUnread(room.id, external);
  return {
    room,
    managed,
    external,
    read,
    get rooms() {
      return opened.rooms;
    },
    get db() {
      return opened.db;
    },
    edit: () => opened.documents.patchAsExternal(external, { roomId: room.id, section: 'Idea', content: 'x', reason: 'prueba' }),
    say: (body: string, blind = false) =>
      opened.rooms.postMessage({ roomId: room.id, author: 'human', body, clientId: crypto.randomUUID(), blind }),
    reply: (body: string) => opened.rooms.postMessage({ roomId: room.id, author: external, body }),
    hears: async () => {
      const page = await opened.rooms.waitForUnread(room.id, external, 0, new AbortController().signal);
      return page.events.length > 0;
    },
    answerBlind(agents = managed) {
      for (const id of agents) {
        const turn = opened.rooms.startTurn(room.id, id);
        opened.rooms.answerTurn(turn, { body: 'Que sí.' });
        opened.rooms.finishTurn(turn, { markRead: true, details: {} });
      }
    },
    reopen() {
      opened.db.close();
      opened = openRooms(dir);
      opened.rooms.closeLostTurns();
      opened.rooms.closeLostBlindRounds();
    },
  };
}

type Opened = ReturnType<typeof openRoom>;

const brakes: Record<string, { stop: (opened: Opened) => void; lift: (opened: Opened) => void }> = {
  'la pausa': {
    stop: ({ rooms, room }) => rooms.setPaused(room.id, true),
    lift: ({ rooms, room }) => rooms.setPaused(room.id, false),
  },
  'el silencio': {
    stop: ({ rooms, room, external }) => rooms.setMuted(room.id, external, true),
    lift: ({ rooms, room, external }) => rooms.setMuted(room.id, external, false),
  },
  'el tope': {
    stop: ({ rooms, room, reply }) => {
      rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
      reply('empiezo');
      assert.throws(() => reply('listo'), /tope/);
    },
    lift: ({ rooms, room }) => rooms.setRules(room.id, { maxAgentMessagesPerRound: 5 }),
  },
  'el tope que rechazó una edición': {
    stop: ({ rooms, room, reply, edit }) => {
      rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
      reply('empiezo');
      assert.throws(edit, /tope/);
    },
    lift: ({ rooms, room }) => rooms.setRules(room.id, { maxAgentMessagesPerRound: 5 }),
  },
  'una ronda a ciegas': {
    stop: ({ say }) => void say('¿Qué opinan?', true),
    lift: ({ rooms, room, answerBlind }) => {
      answerBlind();
      rooms.settleBlindRound(room.id);
    },
  },
};

for (const [name, { stop, lift }] of Object.entries(brakes)) {
  test(`si ${name} termina y la app se reinicia antes de avisar, quien esperaba se entera una vez`, async (t) => {
    const opened = openRoom(t);
    opened.say('@Externo investigá esto');
    opened.read();
    stop(opened);
    opened.read();
    assert.equal(await opened.hears(), false);

    lift(opened);
    opened.reopen();
    assert.deepEqual([await opened.hears(), await opened.hears()], [true, false]);
  });
}

for (const name of ['la pausa', 'el tope', 'una ronda a ciegas']) {
  test(`si responden todos y le escribiste a otro, levantar ${name} no despierta a los demás`, async (t) => {
    const opened = openRoom(t);
    const { rooms, room, say, read, reply, hears } = opened;
    rooms.setRules(room.id, { responders: 'all' });
    say('avancen');
    read();
    brakes[name]!.stop(opened);
    say('@Ana una consulta');
    assert.equal(await hears(), false);
    brakes[name]!.lift(opened);
    assert.equal(await hears(), false);
    reply('terminé');
    assert.throws(() => reply('algo más'), /Nadie te convocó/);
  });
}

test('si responden todos y no llegó a leer tu mensaje, se entera aunque después le escribas a otro', async (t) => {
  const { rooms, room, say, read, hears } = openRoom(t);
  rooms.setRules(room.id, { responders: 'all' });
  read();
  say('avancen');
  say('@Ana una consulta');
  assert.deepEqual([await hears(), await hears()], [true, false]);
  say('@Ana otra cosa');
  assert.equal(await hears(), false);
});

test('si lo vuelven a frenar antes de avisarle, se entera igual', async (t) => {
  const { rooms, room, say, read, hears } = openRoom(t);
  say('@Externo investigá esto');
  read();
  rooms.setPaused(room.id, true);
  rooms.setPaused(room.id, false);
  rooms.setPaused(room.id, true);
  assert.deepEqual([await hears(), await hears()], [true, false]);
});

test('lo que se levanta no avisa a quien no puede publicar', async (t) => {
  const { rooms, room, external, say, read, hears } = openRoom(t);
  say('hola');
  read();
  rooms.setPaused(room.id, true);
  rooms.setPaused(room.id, false);
  assert.equal(await hears(), false);

  say('@Externo investigá esto');
  read();
  rooms.setPaused(room.id, true);
  rooms.setMuted(room.id, external, true);
  rooms.setPaused(room.id, false);
  assert.equal(await hears(), false);
  rooms.setMuted(room.id, external, false);
  assert.equal(await hears(), true);
});

const covers: Record<string, RegExp> = { 'la pausa': /pausa/, 'el silencio': /silencio/ };
const limitNotices = ({ rooms, room }: Opened) =>
  rooms.eventsSince(room.id, 0).filter(({ type, author }) => type === 'pause' && author === 'system').length;

for (const [name, rejected] of Object.entries(covers)) {
  const { stop, lift } = brakes[name]!;
  const limit = brakes['el tope que rechazó una edición']!;

  test(`con la ronda llena, ${name} tapa el tope al editar: queda registrado al reintentar y levantarlo avisa`, async (t) => {
    const opened = openRoom(t);
    const { rooms, room, say, read, reply, edit, hears } = opened;
    rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
    say('@Externo investigá esto');
    reply('empiezo');
    stop(opened);
    assert.throws(edit, rejected);
    read();
    assert.deepEqual([rooms.find(room.id).status, limitNotices(opened), await hears()], ['idle', 0, false]);

    lift(opened);
    assert.deepEqual([await hears(), await hears()], [true, false]);
    for (let attempt = 0; attempt < 2; attempt++) assert.throws(edit, /tope/);
    read();
    assert.deepEqual([rooms.find(room.id).status, limitNotices(opened), await hears()], ['limit', 1, false]);

    limit.lift(opened);
    assert.deepEqual([await hears(), await hears()], [true, false]);
    edit();
  });

  test(`si levantás el tope que frenó una edición durante ${name}, el externo se entera recién cuando termina`, async (t) => {
    const opened = openRoom(t);
    const { rooms, room, say, read, edit, hears } = opened;
    say('@Externo investigá esto');
    limit.stop(opened);
    stop(opened);
    read();
    limit.lift(opened);
    assert.deepEqual([rooms.find(room.id).status, await hears()], ['idle', false]);
    assert.throws(edit, rejected);

    lift(opened);
    assert.deepEqual([await hears(), await hears()], [true, false]);
    edit();
  });

  test(`${name} no levanta el tope que frenó una edición: el externo se entera cuando lo subís`, async (t) => {
    const opened = openRoom(t);
    const { rooms, room, say, read, edit, hears } = opened;
    say('@Externo investigá esto');
    limit.stop(opened);
    read();
    stop(opened);
    lift(opened);
    assert.deepEqual([rooms.find(room.id).status, await hears()], ['limit', false]);
    assert.throws(edit, /tope/);
    assert.equal(limitNotices(opened), 1);

    limit.lift(opened);
    assert.deepEqual([await hears(), await hears()], [true, false]);
    edit();
  });
}

test('si la persona levanta el tope hablándole a otro, se entera quien tenía una respuesta pendiente', async (t) => {
  const opened = openRoom(t);
  const { say, read, reply, hears } = opened;
  say('@Externo investigá esto');
  brakes['el tope']!.stop(opened);
  read();
  assert.equal(await hears(), false);

  say('@Ana y vos, ¿qué ves?');
  assert.deepEqual([await hears(), await hears()], [true, false]);
  reply('listo');
  say('@Ana gracias');
  assert.equal(await hears(), false);
});

test('con la ronda llena, subir el tope no despierta a quien ya contestó', async (t) => {
  const { rooms, room, say, read, reply, hears } = openRoom(t);
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
  say('@Externo investigá esto');
  reply('listo');
  read();
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 5 });
  assert.equal(await hears(), false);
});

test('con la ronda llena, un mensaje para otro no despierta a quien ya contestó', async (t) => {
  const { rooms, room, say, read, reply, hears } = openRoom(t);
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 1 });
  say('@Externo investigá esto');
  reply('listo');
  read();
  say('@Ana gracias');
  assert.equal(await hears(), false);
});

test('si una ronda a ciegas deja la ronda llena, se entera al terminar y otra vez cuando se levanta el tope', async (t) => {
  const { rooms, room, say, read, reply, hears, answerBlind } = openRoom(t);
  rooms.setRules(room.id, { maxAgentMessagesPerRound: 2 });
  say('@Externo investigá esto');
  read();
  say('¿Qué opinan?', true);
  answerBlind();
  rooms.settleBlindRound(room.id);
  assert.deepEqual([await hears(), await hears()], [true, false]);
  assert.throws(() => reply('listo'), /tope/);

  say('@Ana gracias');
  assert.equal(await hears(), true);
  reply('listo');
});

test('si la app se cierra en plena ronda a ciegas, quien esperaba se entera al abrirla, una vez', async (t) => {
  const opened = openRoom(t);
  const { managed, say, read, hears, answerBlind, reopen } = opened;
  say('@Externo investigá esto');
  read();
  say('¿Qué opinan?', true);
  answerBlind(managed.slice(0, 1));
  read();
  assert.equal(await hears(), false);

  reopen();
  assert.deepEqual([await hears(), await hears()], [true, false]);
  opened.reply('listo');
  reopen();
  assert.equal(await hears(), false);
});

test('lo que se dice durante una ronda a ciegas lo avisa su final, y solo a quien convoca', (t) => {
  const { rooms, room, managed, external, say, answerBlind } = openRoom(t);
  const listenedFrom = rooms.lastSeq(room.id);
  const hears = (since: number) => rooms.firstNews(room.id, external, since) !== null;
  say('¿Qué opinan?', true);
  answerBlind(managed.slice(0, 1));
  say('@Ana una cosa más');
  answerBlind(managed.slice(1));
  rooms.settleBlindRound(room.id);
  assert.equal(hears(listenedFrom), false);

  say('¿Y de esto?', true);
  const during = rooms.lastSeq(room.id);
  say('@Externo fijate esto cuando terminen');
  assert.deepEqual([hears(listenedFrom), hears(during)], [false, false]);
  answerBlind();
  rooms.settleBlindRound(room.id);
  assert.deepEqual([hears(listenedFrom), hears(during)], [true, true]);
});

test('quien fue convocado durante una ronda a ciegas se entera cuando termina, aunque algo lo frene', (t) => {
  const endings: Record<string, (opened: ReturnType<typeof openRoom>) => void> = {
    'responden todos': ({ rooms, room, answerBlind }) => {
      answerBlind();
      rooms.settleBlindRound(room.id);
    },
    'se cierra la app': ({ reopen }) => reopen(),
    'se detiene la sala': ({ rooms, room }) => rooms.stop(room.id),
    'empieza otra ronda a ciegas': ({ managed, answerBlind, say }) => {
      answerBlind(managed);
      say('¿Y de esto?', true);
    },
  };
  for (const [name, end] of Object.entries(endings)) {
    const opened = openRoom(t);
    const { room, external, say } = opened;
    const since = opened.rooms.lastSeq(room.id);
    say('¿Qué opinan?', true);
    say('@Externo fijate esto cuando terminen');
    opened.rooms.setPaused(room.id, true);
    assert.equal(opened.rooms.firstNews(room.id, external, since), null, name);
    opened.rooms.setPaused(room.id, false);
    opened.rooms.setPaused(room.id, true);
    end(opened);
    assert.notEqual(opened.rooms.firstNews(room.id, external, since), null, name);
  }
});

test('si una ronda a ciegas termina porque empieza otra, no avisa a quien sigue sin poder publicar', (t) => {
  const { rooms, room, external, say, read, answerBlind } = openRoom(t);
  say('@Externo investigá esto');
  read();
  say('¿Qué opinan?', true);
  answerBlind();
  const since = rooms.lastSeq(room.id);
  say('¿Y de esto?', true);
  assert.equal(rooms.firstNews(room.id, external, since), null);
  answerBlind();
  rooms.settleBlindRound(room.id);
  assert.notEqual(rooms.firstNews(room.id, external, since), null);
});

test('quitarle el silencio a uno no avisa a los demás', (t) => {
  const { rooms, room, managed, external, say, read } = openRoom(t);
  say('@Externo investigá esto');
  read();
  const since = rooms.lastSeq(room.id);
  rooms.setMuted(room.id, managed[0]!, true);
  rooms.setMuted(room.id, managed[0]!, false);
  assert.equal(rooms.firstNews(room.id, external, since), null);
});

test('una convocatoria sigue contando aunque después empiece una ronda a ciegas', (t) => {
  const { rooms, room, external, say } = openRoom(t);
  const since = rooms.lastSeq(room.id);
  say('@Externo hola');
  const at = rooms.firstNews(room.id, external, since);
  assert.notEqual(at, null);
  say('¿Qué opinan?', true);
  assert.deepEqual(rooms.firstNews(room.id, external, since), at);
});

test('la espera no lee lo pendiente si la comprobación de acceso falla', async (t) => {
  const { rooms, room, external, read, say } = openRoom(t);
  read();
  say('@Externo hola');
  const cursor = rooms.cursor(room.id, external);
  const refuse = () => {
    throw new Error('sin acceso');
  };
  await assert.rejects(rooms.waitForUnread(room.id, external, 1000, new AbortController().signal, refuse), /sin acceso/);
  assert.equal(rooms.cursor(room.id, external), cursor);
});

test('la espera comprueba el acceso en la misma transacción que avanza el cursor', async (t) => {
  const { rooms, db, room, external, read, say } = openRoom(t);
  read();
  say('@Externo hola');
  let inTransaction = false;
  await rooms.waitForUnread(room.id, external, 1000, new AbortController().signal, () => {
    inTransaction = db.isTransaction;
  });
  assert.equal(inTransaction, true);
});
