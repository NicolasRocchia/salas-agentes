import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { act, createElement } from 'react';
import { refusal } from '../../src/server/errors.ts';
import { ADAPTERS, type AdapterId } from '../../src/shared/adapters.ts';
import type { AdapterStatus } from '../../src/shared/types.ts';
import type { AdapterStates } from '../../src/web/AgentSetup.tsx';
import type { Trial } from '../../src/web/Welcome.tsx';
import { comeBack, following, mount, readable, settled, typeInto, web } from './mount.ts';

const { Welcome } = await web<typeof import('../../src/web/Welcome.tsx')>('Welcome.tsx');

const installed = (version: string, loggedIn: boolean | null = true): AdapterStatus => ({ ok: true, version, models: null, loggedIn });
const missing: AdapterStatus = { ok: false, reason: 'missing', problem: { message: 'No está.' } };
const outdated = refusal(409, 'codex_outdated', { minimum: '0.153.4', version: '0.130.0', path: 'C:\\Programas\\codex.exe' }).problem;
const claudeInstall = ADAPTERS['claude-code'].install;
const codexInstall = ADAPTERS.codex.install;

function network(t: TestContext, ...checks: (AdapterStates | Promise<AdapterStates> | null)[]) {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    const call = `${method} ${url}`;
    calls.push(body ? `${call} ${body}` : call);
    const found = call === 'GET /api/adapters?sin_modelos' ? await checks.shift() : null;
    return Response.json(found ?? null, { status: found ? 200 : 500 });
  });
  return calls;
}

interface Shown {
  trial?: Trial;
  problem?: string;
  onTry?: (name: string, adapter: AdapterId) => void;
}
const welcome = ({ trial, problem = '', onTry = () => {} }: Shown = {}) => createElement(Welcome, { trial: trial ?? null, problem, onTry, onCreated() {} });
const LOCKABLE = ['#first-room-name', '.welcome-form .primary', '.welcome-form .plain'];
const locked = (container: Element) => LOCKABLE.map((selector) => container.querySelector<HTMLInputElement | HTMLButtonElement>(selector)!.disabled);

const withAgent = {
  es: (agent: string) => [
    `Probar ahora con ${agent}`,
    `«Probar ahora» crea la sala con ${agent} adentro y te deja escrito el primer mensaje, sin enviarlo. Cada respuesta gasta uso de tu cuenta.`,
  ],
  en: (agent: string) => [
    `Try it now with ${agent}`,
    `“Try it now” creates the room with ${agent} in it and leaves the first message written for you, unsent. Every reply counts toward your account's usage.`,
  ],
};
const noAgent = {
  es: ['Probar ahora', 'Cuando haya un agente listo vas a poder probar con un clic. Mientras tanto podés crear una sala vacía y sumar el agente después.'],
  en: ['Try it now', "Once an agent is ready, you'll be able to try it with one click. In the meantime, you can create an empty room and add the agent later."],
};
const toInstall = {
  es: 'Para instalarlo, abrí PowerShell desde el menú Inicio, pegá esto y apretá Enter:',
  en: 'To install it, open PowerShell from the Start menu, paste this and press Enter:',
};

interface Seen {
  cards: string[][];
  alert: string | null;
  again: string;
  offer: string[];
}

const steps: { found: AdapterStates | null; tones: string[]; locked: boolean[]; es: Seen; en: Seen }[] = [
  {
    found: { 'claude-code': installed('2.1.304'), codex: missing },
    tones: ['setup-state ready', 'setup-state problem'],
    locked: [false, false, false],
    es: {
      cards: [
        ['Claude Code', 'Listo · versión 2.1.304'],
        [
          'Codex',
          'No lo encontré',
          'Usa tu cuenta de ChatGPT, con un plan que incluya Codex, o una clave de API de OpenAI.',
          toInstall.es,
          codexInstall,
          'Copiar comando',
          'Si ya tenés Node: npm install -g @openai/codex',
          'Cuando termine, abrí una terminal y corré "codex login". Después volvé a comprobar. Guía oficial de instalación',
          'Guía oficial de instalación',
        ],
      ],
      alert: null,
      again: 'Volver a comprobar',
      offer: withAgent.es('Claude'),
    },
    en: {
      cards: [
        ['Claude Code', 'Ready · version 2.1.304'],
        [
          'Codex',
          'Not found',
          'It uses your ChatGPT account, on a plan that includes Codex, or an OpenAI API key.',
          toInstall.en,
          codexInstall,
          'Copy command',
          'If you already have Node: npm install -g @openai/codex',
          'When it\'s done, open a terminal and run "codex login". Then check again. Official installation guide',
          'Official installation guide',
        ],
      ],
      alert: null,
      again: 'Check again',
      offer: withAgent.en('Claude'),
    },
  },
  {
    found: { 'claude-code': missing, codex: installed('0.130.0', null) },
    tones: ['setup-state problem', 'setup-state'],
    locked: [false, false, false],
    es: {
      cards: [
        [
          'Claude Code',
          'No lo encontré',
          'Usa tu cuenta de Claude. Hace falta un plan pago o una cuenta de Console con crédito: el plan gratuito no lo incluye.',
          toInstall.es,
          claudeInstall,
          'Copiar comando',
          'Cuando termine, abrí una terminal, corré "claude" y usá /login. Después volvé a comprobar. Guía oficial de instalación',
          'Guía oficial de instalación',
        ],
        ['Codex', 'Instalado', 'Versión 0.130.0. No pude confirmar si tiene la sesión iniciada. Si al responder falla, abrí una terminal y corré "codex login".'],
      ],
      alert: null,
      again: 'Volver a comprobar',
      offer: withAgent.es('Codex'),
    },
    en: {
      cards: [
        [
          'Claude Code',
          'Not found',
          "It uses your Claude account. You need a paid plan or a Console account with credit: the free plan doesn't include it.",
          toInstall.en,
          claudeInstall,
          'Copy command',
          'When it\'s done, open a terminal, run "claude" and use /login. Then check again. Official installation guide',
          'Official installation guide',
        ],
        ['Codex', 'Installed', 'Version 0.130.0. Salas couldn\'t confirm whether it\'s signed in. If it fails when replying, open a terminal and run "codex login".'],
      ],
      alert: null,
      again: 'Check again',
      offer: withAgent.en('Codex'),
    },
  },
  {
    found: { 'claude-code': installed('2.1.304', false), codex: { ok: false, reason: 'outdated', problem: outdated } },
    tones: ['setup-state problem', 'setup-state problem'],
    locked: [false, true, false],
    es: {
      cards: [
        ['Claude Code', 'Falta iniciar sesión', 'Para iniciar sesión, abrí una terminal, corré "claude" y usá /login. Después volvé a comprobar.'],
        ['Codex', 'Versión vieja', 'Hace falta Codex CLI 0.153.4 o posterior y encontré la 0.130.0 en C:\\Programas\\codex.exe. Corré "codex update".'],
      ],
      alert: null,
      again: 'Volver a comprobar',
      offer: noAgent.es,
    },
    en: {
      cards: [
        ['Claude Code', 'Not signed in', 'To sign in, open a terminal, run "claude" and use /login. Then check again.'],
        ['Codex', 'Outdated', 'Codex CLI 0.153.4 or later is required, and version 0.130.0 was found at C:\\Programas\\codex.exe. Run "codex update".'],
      ],
      alert: null,
      again: 'Check again',
      offer: noAgent.en,
    },
  },
  {
    found: { 'claude-code': { ok: false, reason: 'broken', problem: { message: 'No respondió a tiempo.' } }, codex: installed('0.130.0', false) },
    tones: ['setup-state problem', 'setup-state problem'],
    locked: [false, true, false],
    es: {
      cards: [
        ['Claude Code', 'No responde', 'No respondió a tiempo.'],
        ['Codex', 'Falta iniciar sesión', 'Para iniciar sesión, abrí una terminal y corré "codex login". Después volvé a comprobar.'],
      ],
      alert: null,
      again: 'Volver a comprobar',
      offer: noAgent.es,
    },
    en: {
      cards: [
        ['Claude Code', 'Not responding', 'No respondió a tiempo.'],
        ['Codex', 'Not signed in', 'To sign in, open a terminal and run "codex login". Then check again.'],
      ],
      alert: null,
      again: 'Check again',
      offer: noAgent.en,
    },
  },
  {
    found: null,
    tones: [],
    locked: [false, true, false],
    es: { cards: [], alert: 'No pude comprobar qué tenés instalado. Probá de nuevo.', again: 'Volver a comprobar', offer: noAgent.es },
    en: { cards: [], alert: "Salas couldn't check what you have installed. Try again.", again: 'Check again', offer: noAgent.en },
  },
];

test('la bienvenida cambia de idioma mientras comprueba y con cada estado de los agentes', async (t) => {
  const first = Promise.withResolvers<AdapterStates>();
  const calls = network(t, first.promise, ...steps.slice(1).map(({ found }) => found));
  const speak = following(t);
  const { container } = await mount(t, welcome());
  const text = (selector: string) => container.querySelector(selector)?.textContent ?? null;
  const again = () => container.querySelector<HTMLButtonElement>('.setup > .row button')!;
  const seen = () => ({
    cards: [...container.querySelectorAll('.setup-card')].map((card) => [...card.querySelectorAll('strong, .setup-state, p, code, button, a')].map((part) => part.textContent)),
    alert: text('.setup > .error'),
    again: again().textContent,
    offer: [text('.welcome-form .primary')!, text('.welcome-steps > .muted')!],
    tones: [...container.querySelectorAll('.setup-state')].map((state) => state.className),
    locked: locked(container),
  });

  const checking = [
    'Te damos la bienvenida a Salas',
    'En una sala conversás con uno o más agentes de IA, que también conversan entre ellos. Vos decidís quién habla y cuándo frenar.',
    'Vos pedís algo', 'Claude', 'lo hace en una copia', 'Codex', 'lo revisa', 'Te toca', 'decidir si se aplica',
    '1. Tené listo un agente',
    'Los agentes son programas que instalás aparte y usan tu propia cuenta. Con uno alcanza.',
    'Comprobando…',
    '2. Creá tu primera sala',
    'Nombre de la sala',
    ...['Probar ahora', 'Crear una sala vacía'],
    noAgent.es[1],
  ];
  assert.deepEqual(readable(container), checking);
  await speak('en');
  assert.deepEqual(readable(container), [
    'Welcome to Salas',
    'In a room you talk with one or more AI agents, and they talk to each other too. You decide who speaks and when to stop.',
    'You ask for something', 'Claude', 'does it in a copy', 'Codex', 'reviews it', 'Your turn', ': decide whether to apply it',
    '1. Get an agent ready',
    'Agents are programs you install separately, and they use your own account. One is enough.',
    'Checking…',
    '2. Create your first room',
    'Room name',
    ...['Try it now', 'Create an empty room'],
    noAgent.en[1],
  ]);
  await speak('es');
  assert.deepEqual(readable(container), checking);

  first.resolve(steps[0]!.found!);
  for (const step of steps) {
    if (step !== steps[0]) await act(() => again().click());
    await settled();
    for (const language of ['es', 'en', 'es'] as const) {
      await speak(language);
      assert.deepEqual(seen(), { ...step[language], tones: step.tones, locked: step.locked });
    }
  }
  assert.deepEqual(calls, steps.map(() => 'GET /api/adapters?sin_modelos'));
});

test('al volver a la ventana se comprueban de nuevo los agentes, hasta que los dos están listos', async (t) => {
  const first = Promise.withResolvers<AdapterStates>();
  const both = (codex: AdapterStatus): AdapterStates => ({ 'claude-code': installed('2.1.304'), codex });
  const calls = network(t, first.promise, null, both(installed('0.130.0', null)), both(installed('0.130.0')));
  const { container } = await mount(t, welcome());
  const shown = () => [...container.querySelectorAll('.setup-state, .setup > .error')].map(({ textContent }) => textContent);

  await comeBack();
  assert.equal(calls.length, 1, 'con una consulta en curso no se suma otra');
  first.resolve(both(missing));
  await settled();
  assert.deepEqual(shown(), ['Listo · versión 2.1.304', 'No lo encontré']);
  for (const expected of [
    ['No pude comprobar qué tenés instalado. Probá de nuevo.'],
    ['Listo · versión 2.1.304', 'Instalado'],
    ['Listo · versión 2.1.304', 'Listo · versión 0.130.0'],
  ]) {
    await comeBack();
    assert.deepEqual(shown(), expected);
  }
  await comeBack();
  assert.equal(calls.length, 4);
});

test('el formulario de la bienvenida cambia de idioma sin perder el nombre escrito, y el aviso de que no se creó tapa al que le llega', async (t) => {
  const calls = network(t, { 'claude-code': installed('2.1.304'), codex: missing });
  const speak = following(t);
  const tried: [string, AdapterId][] = [];
  const { container } = await mount(t, welcome({ problem: 'Lo que avisa la app.', onTry: (...attempt) => tried.push(attempt) }));
  await settled();
  const field = container.querySelector<HTMLInputElement>('#first-room-name')!;
  const press = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click());
  const form = () => readable(container.querySelector('.welcome-form')!);

  const offered = ['Nombre de la sala', 'Probar ahora con Claude', 'Crear una sala vacía'];
  assert.equal(field.value, 'Primera sala');
  assert.deepEqual(form(), [...offered, 'Lo que avisa la app.']);
  await typeInto(field, 'Plan de obra');
  await press('.welcome-form .plain');
  await settled();
  assert.deepEqual(calls.slice(1), ['POST /api/rooms {"name":"Plan de obra"}']);

  const inSpanish = [...offered, 'No se pudo crear la sala. Probá de nuevo.'];
  assert.deepEqual(form(), inSpanish);
  await speak('en');
  assert.deepEqual(form(), ['Room name', 'Try it now with Claude', 'Create an empty room', "The room couldn't be created. Try again."]);
  assert.equal(field.value, 'Plan de obra');
  await speak('es');
  assert.deepEqual(form(), inSpanish);

  await press('.welcome-form .primary');
  assert.deepEqual(tried, [['Plan de obra', 'claude-code']]);
  assert.deepEqual(form(), [...offered, 'Lo que avisa la app.']);
});

test('mientras se crea la primera sala y cuando hay que reintentar, el botón lo dice en el idioma de la pantalla y el formulario queda trabado', async (t) => {
  const found = { 'claude-code': installed('2.1.304'), codex: installed('0.130.0') };
  network(t, found, found);
  const speak = following(t);
  const shown = async (working: boolean) => {
    const { container } = await mount(t, welcome({ trial: { clientId: 'intento', name: 'Plan de obra', adapter: 'codex', working } }));
    await settled();
    return () => [container.querySelector('.welcome-form .primary')!.textContent, container.querySelector('.welcome-steps > .muted')!.textContent, ...locked(container)];
  };
  const creating = await shown(true);
  const retrying = await shown(false);
  const [, helpInSpanish] = withAgent.es('Codex');
  const [, helpInEnglish] = withAgent.en('Codex');

  const inSpanish = [['Creando la sala…', helpInSpanish, true, true, true], ['Reintentar', helpInSpanish, true, false, true]];
  assert.deepEqual([creating(), retrying()], inSpanish);
  await speak('en');
  assert.deepEqual([creating(), retrying()], [['Creating the room…', helpInEnglish, true, true, true], ['Retry', helpInEnglish, true, false, true]]);
  await speak('es');
  assert.deepEqual([creating(), retrying()], inSpanish);
});

test('en Mac, un programa que falta se instala desde la Terminal, con su propio comando', async (t) => {
  t.mock.getter(navigator, 'platform', () => 'MacIntel');
  network(t, { 'claude-code': missing, codex: missing });
  const speak = following(t);
  const { container } = await mount(t, welcome());
  await settled();
  const copied = t.mock.method(navigator.clipboard, 'writeText', async () => {});
  const commands = [ADAPTERS['claude-code'].installMac, ADAPTERS.codex.installMac];
  const explained = () =>
    [...container.querySelectorAll('.install-command')].map((box) => [box.previousElementSibling!.textContent, box.querySelector('code')!.textContent]);

  assert.deepEqual(explained(), commands.map((command) => ['Para instalarlo, abrí la app Terminal, pegá esto y apretá Enter:', command]));
  await speak('en');
  assert.deepEqual(explained(), commands.map((command) => ['To install it, open the Terminal app, paste this and press Enter:', command]));
  for (const button of container.querySelectorAll<HTMLButtonElement>('.install-command button')) await act(async () => button.click());
  assert.deepEqual(copied.mock.calls.map((call) => call.arguments), commands.map((command) => [command]));
});

test('en Mac, si falta iniciar sesión, también dice cómo instalar el comando', async (t) => {
  t.mock.getter(navigator, 'platform', () => 'MacIntel');
  network(t, { 'claude-code': installed('2.1.304', false), codex: installed('0.130.0') });
  const speak = following(t);
  const { container } = await mount(t, welcome());
  await settled();
  const box = container.querySelector('.install-command')!;
  assert.equal(container.querySelectorAll('.install-command').length, 1);
  assert.equal(box.querySelector('code')!.textContent, ADAPTERS['claude-code'].installMac);
  assert.equal(box.previousElementSibling!.textContent, 'Si la Terminal no encuentra ese comando, instalalo primero con esto:');
  await speak('en');
  assert.equal(box.previousElementSibling!.textContent, "If Terminal can't find that command, install it first with this:");
});

test('el botón de copiar avisa en el idioma de la pantalla que copió o que no pudo, y a los dos segundos vuelve a su texto', async (t) => {
  network(t, { 'claude-code': missing, codex: missing });
  const speak = following(t);
  const { container } = await mount(t, welcome());
  await settled();
  const copied = t.mock.method(navigator.clipboard, 'writeText', async (text: string) => {
    if (text === codexInstall) throw new Error('El navegador no dejó copiar.');
  });
  const buttons = [...container.querySelectorAll<HTMLButtonElement>('.install-command button')];
  const labels = () => buttons.map((button) => button.textContent);

  // Con el reloj de la prueba: con el de verdad, una demora del proceso dejaría vencer el aviso antes de mirarlo.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const button of buttons) await act(async () => button.click());
  assert.deepEqual(copied.mock.calls.map((call) => call.arguments), [[claudeInstall], [codexInstall]]);
  assert.deepEqual(labels(), ['Copiado', 'No se pudo copiar']);
  await speak('en');
  assert.deepEqual(labels(), ['Copied', "Couldn't copy"]);
  await speak('es');
  assert.deepEqual(labels(), ['Copiado', 'No se pudo copiar']);

  await act(async () => t.mock.timers.tick(1999));
  assert.deepEqual(labels(), ['Copiado', 'No se pudo copiar']);
  await act(async () => t.mock.timers.tick(1));
  assert.deepEqual(labels(), ['Copiar comando', 'Copiar comando']);
  await speak('en');
  assert.deepEqual(labels(), ['Copy command', 'Copy command']);
  t.mock.timers.reset();
});
