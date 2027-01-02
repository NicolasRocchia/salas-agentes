import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import { refusal } from '../../src/server/errors.ts';
import { ADAPTER_IDS, type AdapterId } from '../../src/shared/adapters.ts';
import type { AdapterStatus, Room } from '../../src/shared/types.ts';
import { comeBack, following, mount, settled, typeInto, web } from './mount.ts';

const { AddAgentDialog } = await web<typeof import('../../src/web/AddAgent.tsx')>('AddAgent.tsx');

type States = Record<AdapterId, AdapterStatus>;
type Answer = () => Response | Promise<Response>;

// Como llega del servidor: el problema que arma él, pasado por JSON.
const arrived = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const ready = (loggedIn: boolean | null = true, models: Record<string, string> | null = null): AdapterStatus => ({ ok: true, version: '9.9.9', models, loggedIn });
const person = { id: 'human', name: 'Ada', adapter: 'human' };
const room = { id: 'plan', name: 'Plan', participants: [person, { id: 'claude', name: 'Claude', adapter: 'claude-code' }] } as unknown as Room;
const elsewhere = { id: 'otra', name: 'Otra', participants: [person, { id: 'codex', name: 'Codex', adapter: 'codex' }] };
const refused = (status: number, problem: object): Answer => () => Response.json(arrived(problem), { status });
const PATH = 'C:\\Programas\\claude.exe';

function network(t: TestContext, states: States | null | Promise<States | null>, options?: Answer) {
  const net = {
    sent: [] as string[],
    states,
    added: (() => Response.json(room)) as Answer,
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    const call = `${method} ${url}`;
    net.sent.push(body ? `${call} ${body}` : call);
    if (call === 'GET /api/adapters') {
      const found = await net.states;
      return Response.json(found, { status: found ? 200 : 500 });
    }
    if (call === 'GET /api/rooms') return Response.json([room, elsewhere]);
    if (call === 'GET /api/chats/options' && options) return options();
    if (call === 'POST /api/rooms/plan/agents') return net.added();
    return Response.json(null, { status: 500 });
  });
  return net;
}

async function stage(t: TestContext, states: States | null | Promise<States | null>, options?: Answer) {
  const net = network(t, states, options);
  let closed = 0;
  const { container } = await mount(t, createElement(AddAgentDialog, { room, onClose: () => void closed++ }));
  await settled();
  const card = (id: AdapterId) => container.querySelectorAll('.setup-card')[ADAPTER_IDS.indexOf(id)]!;
  const own = (id: AdapterId, each: Element) =>
    each.parentElement === card(id) || each.parentElement!.className === 'setup-head' || each.tagName === 'SUMMARY' || card(id).contains(each.closest('.dialog-form'));
  const add = (id: AdapterId) => card(id).querySelector<HTMLButtonElement>('button.primary')!;
  const field = <T extends Element>(name: string, id: AdapterId) => container.querySelector<T>(`#agent-${name}-${id}`)!;
  return {
    net,
    container,
    closed: () => closed,
    add,
    // Cada texto como está en el DOM, sin recortar: así se ven también los espacios. La ayuda de instalación tiene su prueba en la bienvenida.
    says: (id: AdapterId) => [...card(id).querySelectorAll('strong, .setup-state, p, button, summary, label, option')].filter((each) => own(id, each)).map((each) => each.textContent),
    around: () => [...container.querySelectorAll('h2, h3, p, button, summary')].filter((each) => !each.closest('.setup-card')).map((each) => each.textContent),
    summary: (id: AdapterId) => card(id).querySelector('p.muted')!.textContent,
    alert: (id: AdapterId) => [...card(id).children].find((each) => each.getAttribute('role') === 'alert')?.textContent ?? null,
    taken: (id: AdapterId) => card(id).querySelector('details [role="alert"]'),
    options: (id: AdapterId) => [...field('model', id).querySelectorAll('option')].map((each) => each.textContent),
    name: (id: AdapterId, text: string) => typeInto(field<HTMLInputElement>('name', id), text),
    otherModel: (id: AdapterId, text: string) => typeInto(field<HTMLInputElement>('other-model', id), text),
    choose: (id: AdapterId, value: string) =>
      act(() => {
        const select = field<HTMLSelectElement>('model', id);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), 'value')!.set!.call(select, value);
        select.dispatchEvent(new window.Event('change', { bubbles: true }));
      }),
    press: async (button: Element) => {
      await act(async () => (button as HTMLElement).click());
      await settled();
    },
    button: (text: string) => [...container.querySelectorAll('button')].find((each) => each.textContent === text)!,
  };
}

test('con los programas listos el diálogo dice lo de siempre, y en inglés lo suyo', async (t) => {
  const speak = following(t);
  const { says, around, add } = await stage(t, { 'claude-code': ready(), codex: ready(null) });
  const shown = () => ({ around: around(), claude: says('claude-code'), codex: says('codex'), labels: [add('claude-code'), add('codex')].map((each) => each.getAttribute('aria-label')) });
  const spanish = {
    around: [
      'Sumar un agente',
      'Cerrar',
      'Sumá una IA para conversar y trabajar en esta sala.',
      'Agregar un agente nuevo',
      'Responde desde Salas cuando le toca. No necesitás mantener otro chat abierto.',
      'Abrir en una ventana aparte',
      'No pude consultar cómo conectar un chat. Volver a intentar',
      'Volver a intentar',
      '¿Ya tenés un chat abierto que querés traer?',
      'No pude consultar cómo conectar un chat. Volver a intentar',
      'Volver a intentar',
    ],
    claude: [
      'Claude Code',
      '✓ Listo',
      'Usará Claude Sonnet. Se va a llamar Claude-2.',
      'Sumar',
      'Cambiar nombre o modelo',
      'Nombre',
      'Modelo',
      'Predeterminado de Claude Code',
      'Fable',
      'Opus',
      'Sonnet',
      'Haiku, más liviano',
      'Otro…',
    ],
    codex: [
      'Codex',
      'Sesión sin confirmar',
      'Usará el modelo predeterminado de Codex. Se va a llamar Codex.',
      'Ya usás a Codex en otra sala. Es el mismo agente: el modelo que elijas acá vale también ahí.',
      'No pude confirmar que tengas la sesión iniciada. Podés sumarlo igual; si falla, te aviso qué hacer.',
      'Sumar igual',
      'Cambiar nombre o modelo',
      'Nombre',
      'Modelo',
      'Predeterminado de Codex',
      'GPT-6-Astra',
      'GPT-5.6-Luna, más rápido',
      'Otro…',
      'El que Codex elige solo, sin tu configuración personal. Puede ser el que más uso gasta.',
    ],
    labels: ['Sumar Claude Code', 'Sumar igual Codex'],
  };
  assert.deepEqual(shown(), spanish);

  await speak('en');
  assert.deepEqual(shown(), {
    around: [
      'Add an agent',
      'Close',
      'Add an AI to talk and work in this room.',
      'Add a new agent',
      "It replies from Salas when it's its turn. You don't need to keep another chat open.",
      'Open in a separate window',
      "Salas couldn't check how to connect a chat. Try again",
      'Try again',
      'Already have a chat open that you want to bring in?',
      "Salas couldn't check how to connect a chat. Try again",
      'Try again',
    ],
    claude: [
      'Claude Code',
      '✓ Ready',
      'It will use Claude Sonnet. It will be called Claude-2.',
      'Add',
      'Change name or model',
      'Name',
      'Model',
      'Claude Code default',
      'Fable',
      'Opus',
      'Sonnet',
      'Haiku (lighter)',
      'Other…',
    ],
    codex: [
      'Codex',
      'Sign-in not confirmed',
      "It will use Codex's default model. It will be called Codex.",
      "You already use Codex in another room. It's the same agent: the model you choose here applies there too.",
      "Salas couldn't confirm that you're signed in. You can add it anyway; if it fails, Salas will tell you what to do.",
      'Add anyway',
      'Change name or model',
      'Name',
      'Model',
      'Codex default',
      'GPT-6-Astra',
      'GPT-5.6-Luna (faster)',
      'Other…',
      'The one Codex picks on its own, without your personal settings. It may be the one that counts the most toward your usage.',
    ],
    labels: ['Add Claude Code', 'Add Codex anyway'],
  });

  await speak('es');
  assert.deepEqual(shown(), spanish);
});

test('el modelo se nombra igual en la lista y en el resumen, con su nota solo cuando la lista es la de Salas', async (t) => {
  const speak = following(t);
  const { net, summary, options, choose, otherModel, add, press, container } = await stage(t, {
    'claude-code': ready(),
    codex: ready(true, { 'gpt-5.6-luna': 'Luna 5.6', haiku: 'Haiku del programa' }),
  });
  const picked = async (id: AdapterId, value: string) => {
    await choose(id, value);
    return summary(id);
  };
  assert.equal(await picked('claude-code', 'haiku'), 'Usará Claude Haiku, más liviano. Se va a llamar Claude-2.');
  assert.equal(await picked('claude-code', ''), 'Usará el modelo predeterminado de Claude Code. Se va a llamar Claude-2.');
  assert.equal(await picked('claude-code', '*'), 'Usará el modelo predeterminado de Claude Code. Se va a llamar Claude-2.');
  assert.equal(add('claude-code').disabled, true, 'sin el nombre del otro modelo no se puede sumar');
  assert.equal(container.querySelector('label[for="agent-other-model-claude-code"]')!.textContent, 'Nombre del modelo, como lo escribís en Claude Code');
  await otherModel('claude-code', ' haiku ');
  assert.equal(summary('claude-code'), 'Usará Claude Haiku, más liviano. Se va a llamar Claude-2.');
  await otherModel('claude-code', ' claude-opus-9 ');
  assert.equal(summary('claude-code'), 'Usará Claude claude-opus-9. Se va a llamar Claude-2.');
  await press(add('claude-code'));
  assert.equal(net.sent.at(-1), 'POST /api/rooms/plan/agents {"name":"Claude-2","adapter":"claude-code","model":"claude-opus-9"}');

  assert.deepEqual(options('codex'), ['Predeterminado de Codex', 'Luna 5.6', 'Haiku del programa', 'Otro…']);
  assert.equal(await picked('codex', 'gpt-5.6-luna'), 'Usará Codex Luna 5.6. Se va a llamar Codex.');
  await press(add('codex'));
  assert.equal(net.sent.at(-1), 'POST /api/rooms/plan/agents {"name":"Codex","adapter":"codex","model":"gpt-5.6-luna"}');
  assert.equal(await picked('codex', 'haiku'), 'Usará Codex Haiku del programa. Se va a llamar Codex.');

  await speak('en');
  assert.equal(summary('claude-code'), 'It will use Claude claude-opus-9. It will be called Claude-2.');
  assert.equal(container.querySelector('label[for="agent-other-model-claude-code"]')!.textContent, 'Model name, as you type it in Claude Code');
  assert.deepEqual(options('claude-code'), ['Claude Code default', 'Fable', 'Opus', 'Sonnet', 'Haiku (lighter)', 'Other…']);
  assert.deepEqual(options('codex'), ['Codex default', 'Luna 5.6', 'Haiku del programa', 'Other…']);
  assert.equal(summary('codex'), 'It will use Codex Haiku del programa. It will be called Codex.');
  assert.equal(await picked('claude-code', 'haiku'), 'It will use Claude Haiku (lighter). It will be called Claude-2.');
  assert.equal(await picked('claude-code', ''), "It will use Claude Code's default model. It will be called Claude-2.");
  assert.equal(
    container.querySelector('#agent-model-claude-code + p')!.textContent,
    'The one Claude Code picks on its own, without your personal settings. It may be the one that counts the most toward your usage.',
  );

  await choose('claude-code', 'haiku');
  await press(add('claude-code'));
  assert.equal(net.sent.at(-1), 'POST /api/rooms/plan/agents {"name":"Claude-2","adapter":"claude-code","model":"haiku"}');
});

test('un programa que no está listo dice qué le falta, y su problema sale en el idioma de la pantalla', async (t) => {
  const speak = following(t);
  const missing = refusal(409, 'program_not_found', { program: 'Claude Code', command: 'claude' }).problem;
  const silent = refusal(409, 'program_no_version', { program: 'Claude Code', path: PATH }).problem;
  const { net, says, button, press } = await stage(t, arrived({ 'claude-code': { ok: false, reason: 'missing', problem: missing }, codex: ready(false) }));
  const again = async (states: States) => {
    net.states = arrived(states);
    await press(button(says('codex').at(-1)!));
  };

  assert.deepEqual(says('claude-code'), ['Claude Code', 'Falta instalar', 'Falta instalar Claude Code en esta PC.', 'Ver cómo instalarlo', 'Ya lo hice, comprobar']);
  assert.deepEqual(says('codex'), ['Codex', 'Falta iniciar sesión', 'Falta iniciar sesión en Codex.', 'Ver cómo hacerlo', 'Ya lo hice, comprobar']);
  await again({ 'claude-code': ready(false), codex: { ok: false, reason: 'missing', problem: missing } });
  assert.deepEqual(says('claude-code'), ['Claude Code', 'Falta iniciar sesión', 'Falta iniciar sesión en Claude Code.', 'Ver cómo hacerlo', 'Ya lo hice, comprobar']);
  assert.deepEqual(says('codex'), ['Codex', 'Falta instalar', 'Falta instalar Codex en esta PC.', 'Ver cómo instalarlo', 'Ya lo hice, comprobar']);
  await again({ 'claude-code': { ok: false, reason: 'missing', problem: missing }, codex: ready(false) });
  await speak('en');
  assert.deepEqual(says('claude-code'), ['Claude Code', 'Not installed', "Claude Code isn't installed on this PC.", 'See how to install it', "I've done it, check again"]);
  assert.deepEqual(says('codex'), ['Codex', 'Not signed in', "You aren't signed in to Codex.", 'See how to sign in', "I've done it, check again"]);

  await again({ 'claude-code': { ok: false, reason: 'broken', problem: silent }, codex: { ok: false, reason: 'outdated', problem: { message: 'Hace falta otra versión.' } } });
  assert.deepEqual(says('claude-code'), ['Claude Code', 'Not working', `Claude Code was found at ${PATH}, but it didn't respond to --version.`, "I've done it, check again"]);
  assert.deepEqual(says('codex'), ['Codex', 'Not working', 'Hace falta otra versión.', "I've done it, check again"]);
  await speak('es');
  assert.deepEqual(says('claude-code'), ['Claude Code', 'No funciona', `Encontré Claude Code en ${PATH}, pero no respondió a --version.`, 'Ya lo hice, comprobar']);
  assert.deepEqual(says('codex'), ['Codex', 'No funciona', 'Hace falta otra versión.', 'Ya lo hice, comprobar']);

  let arrive!: (states: States) => void;
  net.states = new Promise((resolve) => (arrive = resolve));
  await press(button('Ya lo hice, comprobar'));
  assert.deepEqual(says('codex').slice(-2), ['Hace falta otra versión.', 'Comprobando…']);
  await speak('en');
  assert.deepEqual(says('codex').slice(-2), ['Hace falta otra versión.', 'Checking…']);
  await speak('es');
  await act(async () => arrive({ 'claude-code': ready(), codex: ready() }));
  assert.deepEqual(says('codex').slice(0, 2), ['Codex', '✓ Listo']);
});

test('mientras comprueba los programas lo dice, y si no puede ofrece volver a intentar', async (t) => {
  const speak = following(t);
  let arrive!: (states: States | null) => void;
  const { net, says, around, button, press } = await stage(t, new Promise((resolve) => (arrive = resolve)));
  assert.deepEqual(says('claude-code').slice(0, 4), ['Claude Code', 'Comprobando…', 'Usará Claude Sonnet. Se va a llamar Claude-2.', 'Sumar']);
  await speak('en');
  assert.deepEqual(says('claude-code').slice(0, 4), ['Claude Code', 'Checking…', 'It will use Claude Sonnet. It will be called Claude-2.', 'Add']);
  await act(async () => arrive(null));
  assert.deepEqual(around().slice(4, 7), ["It replies from Salas when it's its turn. You don't need to keep another chat open.", "Salas couldn't check your programs. Try again", 'Try again']);
  assert.equal(says('codex')[1], 'Not checked');
  await speak('es');
  assert.deepEqual(around().slice(4, 7), ['Responde desde Salas cuando le toca. No necesitás mantener otro chat abierto.', 'No pude revisar tus programas. Volver a intentar', 'Volver a intentar']);
  assert.equal(says('codex')[1], 'Sin comprobar');

  net.states = { 'claude-code': ready(), codex: ready() };
  await press(button('Volver a intentar'));
  assert.equal(says('codex')[1], '✓ Listo');
  assert.equal(around().includes('No pude revisar tus programas. Volver a intentar'), false);
});

test('al volver a la ventana se comprueban de nuevo los programas si alguno no estaba listo, salvo mientras suma', async (t) => {
  const { net, says, add } = await stage(t, { 'claude-code': ready(), codex: ready(false) });
  const asked = () => net.sent.filter((call) => call === 'GET /api/adapters').length;
  let finish!: (response: Response) => void;
  net.added = () => new Promise((resolve) => (finish = resolve));
  await act(async () => add('claude-code').click());
  await comeBack();
  assert.equal(asked(), 1);
  await act(async () => finish(Response.json({ message: 'No anda.' }, { status: 500 })));

  await comeBack();
  assert.deepEqual([asked(), says('codex')[1]], [2, 'Falta iniciar sesión']);
  net.states = { 'claude-code': ready(), codex: ready() };
  await comeBack();
  assert.deepEqual([asked(), says('codex')[1]], [3, '✓ Listo']);
  await comeBack();
  assert.equal(asked(), 3);
});

test('mientras consulta cómo conectar un chat lo dice, y si no puede ofrece volver a intentar', async (t) => {
  const speak = following(t);
  let answer!: (response: Response) => void;
  const { net, container, around, press } = await stage(t, { 'claude-code': ready(), codex: ready() }, () => new Promise((resolve) => (answer = resolve)));
  const below = () => around().slice(5);
  const fail = async () => {
    await act(async () => answer(Response.json(null, { status: 500 })));
    await settled();
  };
  const asking = ['Abrir en una ventana aparte', 'Consultando…', '¿Ya tenés un chat abierto que querés traer?', 'Consultando…'];
  const failed = [
    'Abrir en una ventana aparte',
    'No pude consultar cómo conectar un chat. Volver a intentar',
    'Volver a intentar',
    '¿Ya tenés un chat abierto que querés traer?',
    'No pude consultar cómo conectar un chat. Volver a intentar',
    'Volver a intentar',
  ];
  assert.deepEqual(below(), asking);
  await speak('en');
  assert.deepEqual(below(), ['Open in a separate window', 'Loading…', 'Already have a chat open that you want to bring in?', 'Loading…']);
  await speak('es');
  await fail();
  assert.deepEqual(below(), failed);

  await press(container.querySelector('[aria-labelledby="add-existing-title"] button')!);
  assert.deepEqual(below(), asking);
  assert.equal(net.sent.filter((call) => call === 'GET /api/chats/options').length, 2);
  await fail();
  assert.deepEqual(below(), failed);
});

test('un nombre usado se avisa con otro para elegir, y sin nombre no se suma', async (t) => {
  const speak = following(t);
  const { says, summary, name, add, press, container, ...shown } = await stage(t, { 'claude-code': ready(), codex: ready() });
  const taken = () => shown.taken('claude-code');

  await name('claude-code', ' ADA ');
  assert.equal(taken()!.textContent, 'Ese nombre ya está usado. Te propongo Claude-2');
  assert.equal(summary('claude-code'), 'Usará Claude Sonnet. Se va a llamar ADA.');
  assert.equal(add('claude-code').disabled, true);
  await speak('en');
  assert.equal(taken()!.textContent, 'That name is already taken. Suggestion: Claude-2');
  assert.deepEqual(says('claude-code').slice(5, 8), ['Name', 'That name is already taken. Suggestion: Claude-2', 'Claude-2']);
  await speak('es');

  await press(taken()!.querySelector('button')!);
  assert.equal(taken() === null, true);
  assert.equal(container.querySelector<HTMLInputElement>('#agent-name-claude-code')!.value, 'Claude-2');

  await name('claude-code', '  ');
  assert.equal(summary('claude-code'), 'Usará Claude Sonnet. Se va a llamar ….');
  assert.equal(add('claude-code').disabled, true);
  await name('codex', ' CODEX ');
  assert.equal(says('codex')[3], 'Ya usás a CODEX en otra sala. Es el mismo agente: el modelo que elijas acá vale también ahí.');
});

test('cada forma de no poder sumar se explica en el idioma de la pantalla, y el aviso cambia con él', async (t) => {
  const speak = following(t);
  const { net, alert, add, press, name, summary, closed } = await stage(t, { 'claude-code': ready(), codex: ready() });
  const failing = async (answer: Answer, id: AdapterId = 'codex') => {
    net.added = answer;
    await press(add(id));
    const spanish = alert(id);
    await speak('en');
    const english = alert(id);
    await speak('es');
    assert.equal(alert(id), spanish);
    return [spanish, english];
  };

  assert.deepEqual(await failing(refused(409, refusal(409, 'agent_name_other_kind', { name: 'CLAUDE-2' }).problem), 'claude-code'), [
    '"Claude-2" ya lo usa otro participante de Salas. Sumalo con el nombre nuevo que te propongo, o elegí otro.',
    '"Claude-2" is already used by another participant in Salas. Add it with the suggested new name, or choose another.',
  ]);
  assert.equal(summary('claude-code'), 'Usará Claude Sonnet. Se va a llamar Claude-3.');
  assert.equal(alert('codex'), null);

  const gone = refusal(409, 'program_not_found', { program: 'Codex CLI', command: 'codex' }).problem;
  assert.deepEqual(await failing(refused(409, gone)), [
    'No se pudo sumar. No encontré Codex CLI. Instalalo y comprobá que "codex" funcione en una terminal.',
    'Couldn\'t add it. Codex CLI was not found. Install it and check that "codex" works in a terminal.',
  ]);
  assert.deepEqual(await failing(refused(409, { message: 'No está.' })), ['No se pudo sumar. No está.', "Couldn't add it. No está."]);
  assert.deepEqual(await failing(refused(409, refusal(409, 'metasala_entry').problem)), [
    'No se pudo sumar. A una mesa se entra con una credencial de invitado.',
    "Couldn't add it. You need a guest credential to join a table.",
  ]);
  assert.equal(summary('codex'), 'Usará el modelo predeterminado de Codex. Se va a llamar Codex.', 'el nombre no se da por usado si el rechazo fue por otra cosa');

  await name('codex', 'con espacio');
  assert.deepEqual(await failing(refused(400, refusal(400, 'name_invalid', { count: 32 }).problem)), [
    'No se pudo sumar. El nombre lleva hasta 32 letras, números o guiones, sin espacios.',
    "Couldn't add it. A name can have up to 32 letters, numbers, hyphens or underscores, with no spaces.",
  ]);
  assert.equal(alert('claude-code'), null, 'el aviso es de un programa a la vez');
  assert.deepEqual(await failing(refused(400, { message: 'body/model must match pattern "^x$"' })), [
    'No se pudo sumar. body/model must match pattern "^x$"',
    'Couldn\'t add it. body/model must match pattern "^x$"',
  ]);
  assert.deepEqual(await failing(() => new Response('no es de Salas', { status: 404 })), ['No se pudo sumar. El servidor respondió 404.', "Couldn't add it. The server responded with 404."]);
  assert.deepEqual(await failing(refused(500, refusal(500, 'internal').problem)), [
    'No se pudo sumar. Error interno del servidor. Probá de nuevo.',
    "Couldn't add it. Internal server error. Try again.",
  ]);
  const offline = ['No se pudo sumar: no hay conexión con Salas. Probá de nuevo.', "Couldn't add it: there's no connection to Salas. Try again."];
  assert.deepEqual(await failing(() => Promise.reject(new TypeError('Failed to fetch'))), offline);
  assert.deepEqual(await failing(() => Object.assign(Response.json(room), { json: () => Promise.reject(new TypeError('terminated')) })), offline);
  const [unreadable, unreadableEnglish] = await failing(() => new Response('<html>', { status: 200 }));
  assert.match(unreadable!, /^No se pudo sumar\. .+ Probá de nuevo\.$/);
  assert.match(unreadableEnglish!, /^Couldn't add it\. .+ Try again\.$/);
  assert.equal(closed(), 0);

  await name('codex', 'Codex');
  net.added = () => Response.json(room);
  await press(add('codex'));
  assert.equal(closed(), 1);
  assert.equal(net.sent.at(-1), 'POST /api/rooms/plan/agents {"name":"Codex","adapter":"codex","model":null}');
});

test('mientras suma lo dice y no deja hacer otra cosa', async (t) => {
  const speak = following(t);
  let finish!: (response: Response) => void;
  const { net, add, button, container, closed } = await stage(t, { 'claude-code': ready(), codex: ready() });
  net.added = () => new Promise((resolve) => (finish = resolve));
  await act(async () => add('codex').click());
  assert.equal(add('codex').textContent, 'Sumando…');
  assert.equal(add('claude-code').textContent, 'Sumar');
  assert.deepEqual([add('codex').disabled, add('claude-code').disabled, button('Cerrar').disabled], [true, true, true]);
  await speak('en');
  assert.equal(add('codex').textContent, 'Adding…');
  assert.equal(add('codex').getAttribute('aria-label'), 'Add Codex');
  assert.equal(container.querySelector('#add-agent-title')!.textContent, 'Add an agent');
  await act(async () => finish(Response.json(room)));
  assert.equal(closed(), 1);
});
