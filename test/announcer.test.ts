import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { plainText, watchRooms, type Announcement } from '../src/desktop/announcer.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import { onEnd, until } from './helpers.ts';
import { setUp as setUpRoom } from './moderator-setup.ts';

async function setUp(t: TestContext) {
  const started = await setUpRoom(t);
  const ana = started.addAgent('Ana');
  started.addAgent('Beto', undefined, 'codex');
  const announced: Announcement[] = [];
  const stop = watchRooms(started.rooms, (announcement) => announced.push(announcement));
  onEnd(t, stop);
  const joinExternal = (name: string) => {
    const id = started.agents.idByToken(started.agents.create(name).token)!;
    started.rooms.join(started.room.id, id);
    const write = (body: string, ask?: string) => started.rooms.postMessage({ roomId: started.room.id, author: id, body, ...(ask && { ask }) });
    return Object.assign(write, { id });
  };
  return { ...started, ana, announced, stop, joinExternal };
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

test('no avisa si la persona detuvo la sala', async (t) => {
  const { adapter, room, moderator, say, ended, announced } = await setUp(t);
  adapter.scripts.push((turn) => turn.aborted());
  say('@Ana hola');
  await until(() => adapter.turns.length === 1);
  moderator.stop(room.id);
  await ended(1);
  await tick();
  await tick();
  assert.deepEqual(announced, []);
});

test('no avisa el final de una charla si la app se cerró justo cuando terminaba', async (t) => {
  const { adapter, rooms, say, ended, announced, stop } = await setUp(t);
  let thinking = false;
  const closeAtTheEnd = rooms.subscribe((notice) => {
    if (notice.type !== 'room') return;
    if (notice.room.turn) thinking = true;
    else if (thinking) stop();
  });
  onEnd(t, closeAtTheEnd);
  adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
  say('@Ana hola');
  await ended(1);
  await tick();
  await tick();
  assert.deepEqual(announced, []);
});

test('un agente por su cuenta avisa una vez por mensaje de la persona, y solo si lo nombró', async (t) => {
  const { db, room, say, joinExternal, announced } = await setUp(t);
  db.prepare(`UPDATE rooms SET rules = json_set(rules, '$.responders', 'all') WHERE id = ?`).run(room.id);
  const vigia = joinExternal('Vigia');
  const visual = joinExternal('Visual');
  say('revisen esto');
  visual('Lo miro');
  assert.deepEqual(announced, []);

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
  const { adapter, rooms, room, ana, say, announced } = await setUp(t);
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

test('el error que sigue a un permiso avisa al terminar', async (t) => {
  const { adapter, rooms, room, ana, say, announced } = await setUp(t);
  adapter.scripts.push(async () => {
    rooms.change(room.id, () => ({ type: 'run_request', author: ana, body: 'Ana pidió correr “npm test”', details: { command: 'npm test' } }));
    return { ok: false, error: 'Sin sesión.' };
  });
  say('@Ana seguí');
  await until(() => announced.length === 2);
  assert.deepEqual(announced.map(({ title, needsPerson }) => [title, needsPerson]), [['Ana pide permiso para correr un comando', true], ['Pruebas', false]]);
  assert.match(announced[1]!.body, /Ana no pudo responder\. Sin sesión/);
});

test('cada aviso lleva a su sala, y solo reemplaza al mismo aviso del mismo agente en esa sala', async (t) => {
  const { rooms, room, ana, say, joinExternal, announced } = await setUp(t);
  const other = rooms.create('Otra');
  const vigia = joinExternal('Vigia').id;
  const dani = joinExternal('Dani').id;
  rooms.join(other.id, vigia);
  const write = (roomId: string, author: string, ask?: string) => rooms.postMessage({ roomId, author, body: 'Va.', ...(ask && { ask }) });
  const propose = (roomId: string, author: string) => rooms.change(roomId, () => ({ type: 'raise_request', author, body: 'Para la mesa.', details: {} }));
  const askToRun = (roomId: string, author: string) =>
    rooms.change(roomId, () => ({ type: 'run_request', author, body: 'Pidió correr “npm test”', details: { command: 'npm test' } }));

  say('@Vigia y @Dani miren');
  write(room.id, vigia);
  write(room.id, vigia, 'Elegir A o B');
  propose(room.id, ana);
  propose(room.id, vigia);
  askToRun(room.id, ana);
  say('@Vigia mirá', other.id);
  write(other.id, vigia);
  write(other.id, vigia, 'Elegir A o B');
  propose(other.id, vigia);
  askToRun(other.id, vigia);
  write(room.id, vigia, 'Elegir C o D');
  write(room.id, dani, 'Elegir E o F');
  propose(room.id, ana);

  const here = (title: string) => [room.id, title];
  const there = (title: string) => [other.id, title];
  assert.deepEqual(announced.map(({ roomId, title }) => [roomId, title]), [
    here('Vigia escribió'),
    here('Vigia te pide algo'),
    here('Ana propone mandar a la mesa'),
    here('Vigia propone mandar a la mesa'),
    here('Ana pide permiso para correr un comando'),
    there('Vigia escribió'),
    there('Vigia te pide algo'),
    there('Vigia propone mandar a la mesa'),
    there('Vigia pide permiso para correr un comando'),
    here('Vigia te pide algo'),
    here('Dani te pide algo'),
    here('Ana propone mandar a la mesa'),
  ]);
  const replaced = announced.map(({ replaces }) => replaces);
  assert.deepEqual(replaced.map((tag) => replaced.indexOf(tag)), [0, 1, 2, 3, 4, 5, 6, 7, 8, 1, 10, 2]);
});

test('lo que se dice en una mesa no avisa: ya baja a la sala de cada uno', async (t) => {
  const { rooms, agents, announced } = await setUp(t);
  const mesa = rooms.create('Mesa', undefined, true);
  const voice = agents.createGuest('Equipo-Ana', mesa.id);
  rooms.join(mesa.id, voice.id);
  rooms.postMessage({ roomId: mesa.id, author: voice.id, body: 'Necesitamos que elijan.', ask: 'Elegir A o B' });
  assert.deepEqual(announced, []);
});

test('los cambios listos para aplicar avisan una vez, y los que todavía no están no avisan', async (t) => {
  const { adapter, rooms, db, room, ana, say, ended, joinExternal, announced } = await setUp(t);
  const vigia = joinExternal('Vigia');
  const mark = (by: string, ready: boolean, note: string) =>
    rooms.change(room.id, ({ repoVersion }) => {
      const saved = { by, ready, note, version: repoVersion, at: new Date().toISOString() };
      db.prepare('UPDATE rooms SET editor = ?, changes_mark = ? WHERE id = ?').run(by, JSON.stringify(saved), room.id);
      return { type: 'repo_ready', author: by, body: note, details: {} };
    });
  say('@Vigia mirá esto');
  mark(vigia.id, false, 'Falta una revisión');
  assert.deepEqual(announced, []);
  mark(vigia.id, true, 'El envío se cobra aparte');
  const notice = (name: string, body: string) =>
    ({ roomId: room.id, replaces: `${room.id} cambios`, needsPerson: true, title: `${name} dejó cambios listos para aplicar`, body: `${body}\nPruebas` });
  assert.deepEqual(announced.splice(0), [notice('Vigia', 'El envío se cobra aparte')]);

  adapter.scripts.push(async (turn) => {
    mark(ana, true, 'Cambia el total');
    await turn.call('pass', {});
  });
  say('@Ana seguí');
  await ended(1);
  await tick();
  await tick();
  assert.deepEqual(announced.splice(0), [notice('Ana', 'Cambia el total')], 'el final de esa charla no avisa de nuevo');

  adapter.scripts.push(async (turn) => {
    mark(ana, true, 'Cambia el resumen');
    await turn.say('Cambié el resumen.');
  });
  say('@Ana una más');
  await ended(2);
  await until(() => announced.length === 2);
  assert.deepEqual(announced, [
    notice('Ana', 'Cambia el resumen'),
    { roomId: room.id, replaces: room.id, needsPerson: false, title: 'Pruebas', body: 'Ana: Cambié el resumen.' },
  ]);
});

test('el texto de un aviso se corta a los 200 caracteres, contados como se ven', async (t) => {
  const { say, joinExternal, announced } = await setUp(t);
  const vigia = joinExternal('Vigia');
  for (const length of [199, 200, 201]) {
    say('@Vigia seguí');
    vigia('😀'.repeat(length));
  }
  assert.deepEqual(
    announced.map(({ body }) => body),
    [`Pruebas\n${'😀'.repeat(199)}`, `Pruebas\n${'😀'.repeat(200)}`, `Pruebas\n${'😀'.repeat(200)}…`],
  );
});

test('una bandera, una familia o una letra con su acento cuentan como un solo carácter del aviso, y no se parten', async (t) => {
  const { say, joinExternal, announced } = await setUp(t);
  const vigia = joinExternal('Vigia');
  for (const visible of ['🇦🇷', '👩‍👩‍👧', 'e\u0301']) {
    say('@Vigia seguí');
    vigia(`${'x'.repeat(199)}${visible} y sigue`);
    say('@Vigia seguí');
    vigia(visible.repeat(200));
  }
  assert.deepEqual(
    announced.map(({ body }) => body),
    ['🇦🇷', '👩‍👩‍👧', 'e\u0301'].flatMap((visible) => [`Pruebas\n${'x'.repeat(199)}${visible}…`, `Pruebas\n${visible.repeat(200)}`]),
  );
});

// Lo que el escritorio escribe en un aviso. Lo demás sale de la sala y queda como se escribió.
const es = {
  raise: 'Ana propone mandar a la mesa',
  run: 'Ana pide permiso para correr un comando',
  ask: 'Vigia te pide algo',
  ready: 'Ana dejó cambios listos para aplicar',
  wrote: 'Vigia escribió',
  limit: 'Pruebas: llegó al tope de mensajes',
  ended: 'Los agentes terminaron.',
};
const en: typeof es = {
  raise: 'Ana proposes sending a message to the table',
  run: 'Ana asks for permission to run a command',
  ask: 'Vigia asks you for something',
  ready: 'Ana left changes ready to apply',
  wrote: 'Vigia replied',
  limit: 'Pruebas: message cap reached',
  ended: 'The agents have finished.',
};
const shown = (announced: Announcement[]) => announced.map(({ title, body }) => [title, body]);

const REACHED = { es: 'Los agentes llegaron al tope de la ronda: 1.', en: "The agents reached the round's cap: 1." };

for (const [language, phrases, earlier, earlierPhrases] of [['es', es, 'en', en], ['en', en, 'es', es]] as const) {
  test(`con la pantalla en ${language}, cada aviso sale en ese idioma y lo que trae de la sala queda como se escribió`, async (t) => {
    t.after(() => setLanguage('es'));
    setLanguage(language);
    const { adapter, rooms, db, room, ana, say, ended, setRule, joinExternal, announced } = await setUp(t);
    const vigia = joinExternal('Vigia');
    const told: Omit<Announcement, 'replaces'>[] = [];
    const sofar = (...more: [title: string, body: string, needsPerson: boolean][]) => {
      told.push(...more.map(([title, body, needsPerson]) => ({ roomId: room.id, needsPerson, title, body })));
      assert.deepEqual(announced.map(({ replaces, ...rest }) => rest), told);
    };
    say('@Vigia mirá esto');
    vigia('Ya lo miro.');
    vigia('Necesito que elijas.', 'Elegir A o B');
    sofar([phrases.wrote, 'Pruebas\nYa lo miro.', false], [phrases.ask, 'Elegir A o B\nPruebas', true]);

    adapter.scripts.push(async (turn) => {
      rooms.change(room.id, () => ({ type: 'raise_request', author: ana, body: 'Para la mesa: **listo**.', details: {} }));
      rooms.change(room.id, () => ({ type: 'run_request', author: ana, body: 'Ana pidió correr “npm test”', details: { command: 'npm test' } }));
      await turn.call('pass', {});
    });
    say('@Ana seguí');
    await ended(1);
    await tick();
    await tick();
    // El permiso ya avisó: el final de esa charla no avisa de nuevo.
    sofar([phrases.raise, 'Para la mesa: listo.\nPruebas', true], [phrases.run, 'Pruebas', true]);

    adapter.scripts.push(async (turn) => void (await turn.call('pass', {})));
    say('@Ana otra vez');
    await ended(2);
    await until(() => announced.length === 5);
    sofar(['Pruebas', phrases.ended, false]);

    const at = new Date().toISOString();
    rooms.change(room.id, ({ repoVersion }) => {
      db.prepare('UPDATE rooms SET editor = ?, changes_mark = ? WHERE id = ?').run(ana, JSON.stringify({ by: ana, ready: true, note: 'Suma el **envío**', version: repoVersion, at }), room.id);
      return { type: 'repo_ready', author: ana, body: 'Suma el envío', details: {} };
    });
    sofar([phrases.ready, 'Suma el **envío**\nPruebas', true]);

    setRule('maxAgentMessagesPerRound', 1);
    adapter.scripts.push(async (turn) => void (await turn.say('@Beto seguí')));
    say('@Ana una más');
    await until(() => announced.length === 7);
    await ended(3);
    await tick();
    await tick();
    sofar([phrases.limit, 'Ana: @Beto seguí', false]);
    const replaced = announced.map(({ replaces }) => replaces);
    assert.deepEqual(replaced.map((tag) => replaced.indexOf(tag)), [0, 1, 2, 3, 0, 5, 0], 'las respuestas, el final y el tope comparten aviso; cada pedido tiene el suyo');
  });

  test(`con la pantalla en ${language}, el tope de una sala sin charla abierta se avisa con lo que dice el registro`, async (t) => {
    t.after(() => setLanguage('es'));
    setLanguage(language);
    const { say, setRule, joinExternal, announced } = await setUp(t);
    const vigia = joinExternal('Vigia');
    setRule('maxAgentMessagesPerRound', 1);
    say('@Vigia seguí');
    vigia('Primero');
    assert.throws(() => vigia('Segundo'), { code: 'post_limit' });
    await tick();
    assert.deepEqual(shown(announced), [
      [phrases.wrote, 'Pruebas\nPrimero'],
      [phrases.limit, REACHED[language]],
    ]);
  });

  test(`una charla en la que nadie dijo nada avisa en el idioma que hay cuando termina (${language}), no en el que había cuando empezó`, async (t) => {
    t.after(() => setLanguage('es'));
    setLanguage(earlier);
    const { adapter, say, announced } = await setUp(t);
    const waiting = Promise.withResolvers<void>();
    adapter.scripts.push(async (turn) => {
      await waiting.promise;
      await turn.call('pass', {});
    });
    say('@Ana seguí');
    try {
      await until(() => adapter.turns.length === 1);
      setLanguage(language);
    } finally {
      waiting.resolve();
    }
    await until(() => announced.length === 1);
    assert.deepEqual(shown(announced), [['Pruebas', phrases.ended]]);
  });

  test(`el tope que llega mientras piensa alguien que todavía no dijo nada trae la frase del escritorio, en el idioma de ese momento (${language})`, async (t) => {
    t.after(() => setLanguage('es'));
    setLanguage(earlier);
    const { adapter, say, setRule, ended, joinExternal, announced } = await setUp(t);
    const vigia = joinExternal('Vigia');
    const waiting = Promise.withResolvers<void>();
    adapter.scripts.push(async (turn) => {
      await waiting.promise;
      await turn.call('pass', {});
    });
    say('@Ana y @Vigia sigan');
    try {
      await until(() => adapter.turns.length === 1);
      vigia('Primero');
      setRule('maxAgentMessagesPerRound', 1);
      setLanguage(language);
      assert.throws(() => vigia('Segundo'), { code: 'post_limit' });
    } finally {
      waiting.resolve();
    }
    await ended(1);
    await tick();
    assert.deepEqual(shown(announced), [
      [earlierPhrases.wrote, 'Pruebas\nPrimero'],
      [phrases.limit, phrases.ended],
    ]);
  });
}

test('un mismo observador escribe cada aviso en el idioma que hay en ese momento', async (t) => {
  t.after(() => setLanguage('es'));
  const { rooms, room, ana, say, joinExternal, announced } = await setUp(t);
  const vigia = joinExternal('Vigia');
  const expected: string[] = [];
  for (const [language, phrases] of [['es', es], ['en', en], ['es', es]] as const) {
    setLanguage(language);
    say('@Vigia seguí');
    vigia('Va.');
    vigia('Necesito que elijas.', 'Elegir A o B');
    rooms.change(room.id, () => ({ type: 'raise_request', author: ana, body: 'Para la mesa.', details: {} }));
    rooms.change(room.id, () => ({ type: 'run_request', author: ana, body: 'Ana pidió correr “npm test”', details: { command: 'npm test' } }));
    expected.push(phrases.wrote, phrases.ask, phrases.raise, phrases.run);
  }
  assert.deepEqual(announced.map(({ title }) => title), expected);
});

test('saca los signos de Markdown sin tocar los nombres del código', () => {
  assert.equal(plainText('## Listo\n\n- **Uno:** mirá [el plan](https://ejemplo.invalid)\n> `repo_run_result` y 2 * 3 * 4'), 'Listo Uno: mirá el plan repo_run_result y 2 * 3 * 4');
  assert.equal(plainText('```ts\nconst a = 1;\n```'), 'const a = 1;');
  assert.ok(plainText('**'.repeat(50_000)).length <= 2_000);
  assert.equal(plainText(`${'\n'.repeat(1_999)}🐝`), '');
});
