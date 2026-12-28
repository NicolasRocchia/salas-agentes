import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { act, createElement, useState } from 'react';
import { refusal } from '../../src/server/errors.ts';
import type { AlertLevel, Participant, Room, RoomRules } from '../../src/shared/types.ts';
import { following, mount, outline, settled, web } from './mount.ts';

export type Answer = () => Response | Promise<Response>;
export type Speak = ReturnType<typeof following>;
export type Lines = string[];
type Refused = Parameters<typeof refusal> extends [number, ...infer Call] ? Call : never;

export const es = {
  title: 'Ajustes de la sala',
  close: 'Cerrar',
  cancel: 'Cancelar',
  repo: {
    title: 'Repo',
    choose: 'Elegí un repo de Git para que los agentes lo lean. Lo que lean se envía al proveedor de cada uno.',
    path: 'Ruta de la carpeta',
    pathExample: 'D:\\Proyectos\\mi-repo',
    associate: 'Asociar',
    pick: 'Elegir carpeta',
    change: 'Cambiar',
    remove: 'Quitar',
    sent: 'Lo que los agentes leen se envía al proveedor de cada uno.',
    sentCutsTurn: 'Lo que los agentes leen se envía al proveedor de cada uno. Si cambiás algo de acá ahora, se corta el turno en curso.',
    editor: 'Quién puede editar',
    noEditor: 'Nadie: solo lectura',
    editsCopy: 'Edita una copia. Nada llega a tu carpeta hasta que lo apliques desde la pestaña Cambios. Para correr los tests u otro comando, te pide permiso cada vez.',
    ownPermissions: (name: string) => `${name} usa los permisos de su propio programa. Si ahí puede escribir en tu carpeta, la app no lo puede frenar.`,
    readers: 'Conectados por su cuenta que pueden leerlo',
    pendingFirst: 'Para cambiar el repo, primero aplicá o descartá los cambios pendientes.',
  },
  ask: {
    title: ['¿Usar ', ' en esta sala?'],
    will: {
      one: 'Van a poder leerlo: Ana. Lo que lean se envía al proveedor de cada uno.',
      two: 'Van a poder leerlo: Ana y Beto. Lo que lean se envía al proveedor de cada uno.',
      three: 'Van a poder leerlo: Ana, Beto y {names}. Lo que lean se envía al proveedor de cada uno.',
    },
    too: {
      one: 'Si vuelven a la sala, también: Dani.',
      two: 'Si vuelven a la sala, también: Dani y Eli.',
    },
    back: {
      one: 'Si vuelven a la sala, van a poder leerlo: Dani.',
      three: 'Si vuelven a la sala, van a poder leerlo: Dani, Eli y {count}.',
    },
    stopsEditing: (name: string) => `${name} deja de editar.`,
    use: 'Usar este repo',
  },
  rules: {
    title: 'Reglas',
    responders: 'Quién responde',
    mentioned: 'Solo el mencionado',
    all: 'Todos, aunque mencione a alguien',
    limit: 'Máximo de mensajes entre todos los agentes antes de esperarte (1 a 30)',
    unlimited: 'Sin tope',
    unlimitedHelp:
      'Los agentes siguen hasta que pauses o detengas, aunque se pasen la palabra en círculo. A los que se conectaron por su cuenta también se les renueva solo el cupo: cuánto pueden leer y editar antes de esperarte.',
  },
  mesa: {
    title: 'Mesa',
    spokesperson: 'Vocero: qué agente propone textos para la mesa',
    noSpokesperson: 'Nadie: solo escribís vos',
    spokespersonHelp: 'El vocero propone un texto y te queda en la sala, con el botón «Enviar». Nada sube a la mesa sin que lo mandes vos.',
    liftsLimit: 'Responder a la mesa aunque la ronda esté llena',
    liftsLimitHelp:
      'Cada mensaje que baja de la mesa vuelve a abrir lugar para tus agentes. Si no, esperan a que escribas. Otra sala les puede dar la palabra hasta 3 veces antes de tu próximo mensaje.',
  },
  alerts: {
    title: 'Avisos de Windows',
    level: 'Cuándo avisarte de esta sala',
    all: 'Si me necesitan o responden',
    needed: 'Solo si me necesitan',
    never: 'Nunca',
    help: 'Salen solo si la ventana de Salas no está al frente. «Solo si me necesitan» avisa cuando un agente te pide algo o quiere correr un comando. «Si me necesitan o responden» suma las respuestas, los errores y el tope de mensajes. Si no ves ninguno, revisá las notificaciones en la configuración de Windows.',
  },
  told: {
    repo_path_not_absolute: 'Escribí la ruta completa de la carpeta.',
    repo_folder_not_found: 'No encontré esa carpeta.',
    repo_folder_not_trusted: 'Git no confía en esa carpeta porque es de otro usuario de Windows.',
    repo_folder_not_git: 'Esa carpeta no es un repo de Git.',
    git_missing: 'No encontré Git. Instalalo y volvé a abrir la app.',
    changes_pending: 'Primero aplicá o descartá los cambios pendientes.',
    blind_round_running: 'Primero tiene que terminar la ronda a ciegas.',
    repo_not_set: 'Primero asociá un repo.',
    editor_not_agent: 'Solo puede editar un agente de esta sala.',
    editor_is_guest: 'Un invitado de otra sala no puede editar el repo.',
    reader_is_guest: 'Un invitado de otra sala no lee el repo.',
    reader_is_launched: 'Los agentes que lanza la app ya pueden leer el repo.',
    reader_is_editor: 'Está editando el repo. Primero elegí a otro editor.',
    agent_not_in_room: 'Ese agente no está en la sala.',
    spokesperson_not_agent: 'El vocero tiene que ser un agente de esta sala.',
    not_in_metasala: 'Esta sala no pertenece a una mesa.',
    window_only: 'Eso se hace desde la ventana de Salas.',
    alerts_app_only: 'Los avisos de Windows se eligen desde la app de Salas.',
    picker_app_only: 'Escribí la ruta: el selector solo está en la app de escritorio.',
    room_not_found: 'No existe esa sala.\nSalas disponibles:\n- Otra (un-id)',
    internal: 'Error interno del servidor.',
    status: 'El servidor respondió 502.',
    unanswered: 'No hubo respuesta de Salas. Probá de nuevo.',
    changeUnanswered: 'No hubo respuesta de Salas. Revisá si se hizo antes de repetirlo.',
  },
};

export type Said = typeof es;
export type Code = keyof Said['told'];

export const en: Said = {
  title: 'Room settings',
  close: 'Close',
  cancel: 'Cancel',
  repo: {
    title: 'Repo',
    choose: "Choose a Git repo for the agents to read. What they read is sent to each agent's provider.",
    path: 'Folder path',
    pathExample: 'D:\\Projects\\my-repo',
    associate: 'Use this folder',
    pick: 'Choose folder',
    change: 'Change',
    remove: 'Remove',
    sent: "What the agents read is sent to each agent's provider.",
    sentCutsTurn: "What the agents read is sent to each agent's provider. If you change anything here now, the current turn ends.",
    editor: 'Who can edit',
    noEditor: 'No one: read-only',
    editsCopy: 'It edits a copy. Changes only reach your folder when you apply them from the Changes tab. It asks for your permission each time it needs to run the tests or another command.',
    ownPermissions: (name) => `${name} uses the permissions of its own program. If that program lets it write to your folder, the app can't stop it.`,
    readers: 'Agents connected on their own that can read it',
    pendingFirst: 'To change the repo, first apply or discard the pending changes.',
  },
  ask: {
    title: ['Use ', ' in this room?'],
    will: {
      one: 'Ana will be able to read it. What it reads is sent to its provider.',
      two: "Ana and Beto will be able to read it. What they read is sent to each agent's provider.",
      three: "Ana, Beto, and {names} will be able to read it. What they read is sent to each agent's provider.",
    },
    too: {
      one: 'Dani will also be able to read it if it comes back to the room.',
      two: 'Dani and Eli will also be able to read it if they come back to the room.',
    },
    back: {
      one: 'Dani will be able to read it if it comes back to the room.',
      three: 'Dani, Eli, and {count} will be able to read it if they come back to the room.',
    },
    stopsEditing: (name) => `${name} will stop editing.`,
    use: 'Use this repo',
  },
  rules: {
    title: 'Rules',
    responders: 'Who answers',
    mentioned: 'Only agents that are mentioned',
    all: 'All agents, even if I mention one',
    limit: 'Maximum number of messages from all the agents combined before they wait for you (1 to 30)',
    unlimited: 'No cap',
    unlimitedHelp:
      'The agents keep going until you pause or stop the room, even if they keep giving each other the floor in a loop. Agents connected on their own also get their quota refilled automatically: how much they can read and edit before waiting for you.',
  },
  mesa: {
    title: 'Table',
    spokesperson: 'Spokesperson: which agent proposes messages for the table',
    noSpokesperson: 'No one: only you write',
    spokespersonHelp: 'The spokesperson proposes a message that stays in the room with a “Send” button. Nothing goes up to the table until you send it.',
    liftsLimit: 'Answer the table even if the round is full',
    liftsLimitHelp:
      'Each message from the table makes room for your agents to answer again. Otherwise, they wait for you to write. Another room can give them the floor up to 3 times before your next message.',
  },
  alerts: {
    title: 'Windows notifications',
    level: 'When to notify you about this room',
    all: 'When an agent needs me or replies',
    needed: 'Only when an agent needs me',
    never: 'Never',
    help: 'Notifications only appear when the Salas window is in the background. “Only when an agent needs me” notifies you when an agent asks you for something or wants to run a command. “When an agent needs me or replies” also notifies you of replies, errors, and when the message cap is reached. If none appear, check your notification settings in Windows.',
  },
  told: {
    repo_path_not_absolute: 'Enter the full path to the folder.',
    repo_folder_not_found: 'That folder was not found.',
    repo_folder_not_trusted: "Git doesn't trust that folder because it belongs to another Windows user.",
    repo_folder_not_git: "That folder isn't a Git repo.",
    git_missing: 'Git was not found. Install it and reopen the app.',
    changes_pending: 'Apply or discard the pending changes first.',
    blind_round_running: 'The blind round has to finish first.',
    repo_not_set: 'Choose a repo for this room first.',
    editor_not_agent: 'Only an agent in this room can edit the repo.',
    editor_is_guest: "A guest from another room can't edit the repo.",
    reader_is_guest: "A guest from another room can't read the repo.",
    reader_is_launched: 'Agents launched by the app can already read the repo.',
    reader_is_editor: 'This agent is the repo editor. Choose another editor first.',
    agent_not_in_room: "That agent isn't in this room.",
    spokesperson_not_agent: 'The spokesperson must be an agent in this room.',
    not_in_metasala: "This room isn't joined to a table.",
    window_only: 'That has to be done from the Salas window.',
    alerts_app_only: 'Windows notifications are set from the Salas app.',
    picker_app_only: 'Type the path: the folder picker is only in the desktop app.',
    room_not_found: "That room doesn't exist.\nAvailable rooms:\n- Otra (un-id)",
    internal: 'Internal server error.',
    status: 'The server responded with 502.',
    unanswered: "Salas didn't respond. Try again.",
    changeUnanswered: "Salas didn't respond. Check whether it went through before trying again.",
  },
};

export const RULES: RoomRules = { responders: 'all', maxAgentMessagesPerRound: 6, unlimited: false, metasalaLiftsLimit: false };
export const HUMAN: Seat = { id: 'human', name: 'Vos', adapter: 'human' };
export const ANA: Seat = { id: 'ana', name: 'Ana', adapter: 'claude-code' };
export const BETO: Seat = { id: 'beto', name: 'Beto', adapter: 'external', readsRepo: true, repoAllowed: true };
export const CARO: Seat = { id: 'caro', name: 'Caro', adapter: 'external', readsRepo: false, repoAllowed: false };
export const GUEST: Seat = { id: 'ines', name: 'Inés', adapter: 'external', guest: true, readsRepo: false, repoAllowed: false };
export const MESA: Seat = { id: 'mesa', name: 'Mesa', adapter: 'external', guest: true, convenes: true, readsRepo: false, repoAllowed: false };
export const EVERYONE = [HUMAN, ANA, BETO, CARO, GUEST];
export const AGENTS = [['ana', 'Ana'], ['beto', 'Beto'], ['caro', 'Caro']] as const;
export const REPO = 'C:\\Salas\\repo';
export const OTHER = 'C:\\Salas\\otro';
export const ROOMS = { rooms: '\n- Otra (un-id)' };

type Seat = Pick<Participant, 'id' | 'name' | 'adapter' | 'readsRepo' | 'repoAllowed' | 'guest' | 'convenes'>;
export type Shown = Pick<Room, 'id' | 'repo' | 'editor' | 'pendingChanges' | 'absentReaders' | 'spokesperson' | 'rules'> & { turn: { id: string } | null; participants: Seat[] };

export const room = (over: Partial<Shown> = {}) =>
  ({ id: 'plan', repo: null, editor: null, turn: null, pendingChanges: 0, absentReaders: [], spokesperson: null, rules: RULES, participants: EVERYONE, ...over }) as unknown as Room;

export const answer = (body: unknown, status = 200): Answer => () => Response.json(body, { status });
export const coded = (status: number, ...call: Refused): Answer => answer(refusal(status, ...call).problem, status);
export const level = (value: AlertLevel | null): Answer => answer({ level: value });
export const silent: Answer = () => {
  throw new TypeError('fetch failed');
};
export const broken: Answer = () => new Response('<html>', { status: 502 });

export function held() {
  let release!: (answer: Answer) => void;
  const waiting = new Promise<Answer>((resolve) => (release = resolve));
  return {
    answer: (async () => (await waiting)()) as Answer,
    release: async (answer: Answer) => {
      release(answer);
      await settled();
    },
  };
}

function network(t: TestContext) {
  const net = {
    sent: [] as string[],
    next: [] as Answer[],
    asked: (...expected: string[]) => assert.deepEqual(net.sent.splice(0), expected),
  };
  t.mock.method(globalThis, 'fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: string } = {}) => {
    net.sent.push(body === undefined ? `${method} ${url}` : `${method} ${url} ${body}`);
    return (net.next.shift() ?? answer({}))();
  });
  return net;
}

export const sent = {
  alerts: (id = 'plan') => `GET /api/rooms/${id}/alerts`,
  level: (value: AlertLevel) => `PUT /api/rooms/plan/alerts ${JSON.stringify({ level: value })}`,
  repo: (path: string | null) => `PUT /api/rooms/plan/repo ${JSON.stringify({ path })}`,
  editor: (agentId: string | null) => `PUT /api/rooms/plan/repo/editor ${JSON.stringify({ agentId })}`,
  reads: (id: string, readsRepo: boolean) => `PATCH /api/rooms/plan/agents/${id} ${JSON.stringify({ readsRepo })}`,
  rules: (changes: Partial<RoomRules>) => `PATCH /api/rooms/plan/rules ${JSON.stringify(changes)}`,
  spokesperson: (agentId: string | null) => `PUT /api/rooms/plan/spokesperson ${JSON.stringify({ agentId })}`,
  picker: 'POST /api/pick-folder {}',
};

export const press = async (control: Element) => {
  await act(async () => (control as HTMLElement).click());
  await settled();
};

export const pick = async (select: Element, value: string) => {
  await act(async () => {
    (select as HTMLSelectElement).value = value;
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  });
  await settled();
};

// El árbol saldría igual aunque algo se hubiera vuelto a montar, o aunque un control mostrara otra cosa que su atributo:
// lo que devuelve kept se compara como objeto, con lo que cada uno tiene elegido, y el foco tiene que seguir donde estaba.
export async function said<T>(speak: Speak, read: () => T, expected: (P: Said) => T, kept: () => unknown[]) {
  const live = () => {
    const parts = kept();
    const chosen = parts.map((each) => {
      const { value, checked, selected, disabled } = (each ?? {}) as Partial<HTMLInputElement & HTMLOptionElement>;
      return [value, checked, selected, disabled];
    });
    return { parts, chosen, focused: document.activeElement };
  };
  const before = live();
  const same = (lost: string) => {
    const now = live();
    assert.ok(now.parts.length === before.parts.length && now.parts.every((each, index) => each === before.parts[index]), lost);
    assert.deepEqual(now.chosen, before.chosen, lost);
    assert.equal(now.focused, before.focused, lost);
  };
  assert.deepEqual(read(), expected(es));
  await speak('en');
  assert.deepEqual(read(), expected(en));
  same('al pasar al inglés se perdió algo');
  await speak('es');
  assert.deepEqual(read(), expected(es));
  same('al volver al español se perdió algo');
}

let desktop = false;

export function asDesktop() {
  Object.defineProperty(navigator, 'userAgent', { value: `${navigator.userAgent} Electron/45.7.0`, configurable: true });
  desktop = true;
}

export async function stage(t: TestContext, first: Room, alerts: Answer = level(null)) {
  const { RoomSettings } = await web<typeof import('../../src/web/RoomSettings.tsx')>('RoomSettings.tsx');
  const net = network(t);
  net.next.push(alerts);
  const closed: string[] = [];
  let set!: (next: Room) => void;
  function Stage() {
    const [shown, setShown] = useState(first);
    set = setShown;
    return createElement(RoomSettings, { room: shown, onClose: () => void closed.push('close') });
  }
  const { container } = await mount(t, createElement(Stage));
  await settled();
  net.asked(sent.alerts(first.id));
  const one = <T extends Element = HTMLElement>(selector: string) => {
    const found = container.querySelector<T>(selector);
    assert.ok(found, selector);
    return found;
  };
  return {
    net,
    closed,
    one,
    all: <T extends Element = HTMLElement>(selector: string) => [...container.querySelectorAll<T>(selector)],
    has: (selector: string) => container.querySelector(selector) !== null,
    shown: () => [...container.children].flatMap((each) => outline(each)),
    block: (name: Block) => outline(one(`section[aria-labelledby="${name}-title"]`)),
    parts: () => [...container.querySelectorAll('*')],
    arrive: async (next: Room) => {
      await act(() => set(next));
      await settled();
    },
  };
}

type Block = 'repo' | 'rules' | 'mesa-rules' | 'alerts';
type Below = (string | Lines)[];
type Agents = readonly (readonly [id: string, name: string])[];

export const ON = '[checked=""]';
export const LOCKED = '[disabled=""][checked=""]';

const within = (head: string, ...below: Below): Lines => [head, ...below.flat().map((line) => `  ${line}`)];
const off = (disabled?: boolean) => (disabled ? '[disabled=""]' : '');
const option = (value: string, label: string) => `option[value="${value}"] "${label}"`;
const alertOf = (problem?: string) => (problem === undefined ? [] : [`p.error[role="alert"] "${problem}"`]);
const titled = (name: Block, title: string, ...below: Below) => within(`section.dialog-block[aria-labelledby="${name}-title"]`, `h3[id="${name}-title"] "${title}"`, ...below);

export const dialogOf = (P: Said, ...blocks: Lines[]) =>
  within('dialog.dialog.medium[aria-labelledby="settings-title"][open=""]', within('div.dialog-head', `h2[id="settings-title"] "${P.title}"`, `button.small "${P.close}"`), ...blocks);

interface RepoView {
  repo?: string;
  turn?: boolean;
  agents?: Agents;
  edits?: boolean;
  own?: string;
  readers?: [name: string, marks: string][];
  pending?: boolean;
  typed?: string;
  busy?: boolean;
  told?: string;
  ask?: Lines;
}

export function repoBlock(P: Said, { repo, turn, agents = [], edits, own, readers = [], pending, typed = '', busy, told, ask }: RepoView = {}): Lines {
  const stuck = off(busy || pending);
  const chosen =
    repo === undefined
      ? [`p.muted "${P.repo.choose}"`]
      : [
          `p.repo-path.mono "${repo}"`,
          `p.muted "${turn ? P.repo.sentCutsTurn : P.repo.sent}"`,
          `label[for="repo-editor"] "${P.repo.editor}"`,
          within(`select[id="repo-editor"]${off(busy)}`, option('', P.repo.noEditor), ...agents.map(([id, name]) => option(id, name))),
          edits ? [`p.muted "${P.repo.editsCopy}"`] : [],
          own ? [`p.muted "${P.repo.ownPermissions(own)}"`] : [],
          readers.length > 0
            ? within(`fieldset.repo-readers${off(busy)}`, `legend "${P.repo.readers}"`, ...readers.map(([name, marks]) => within('label', `input[type="checkbox"]${marks}`, `"${name}"`)))
            : [],
          pending ? [`p.muted "${P.repo.pendingFirst}"`] : [],
        ];
  const form =
    desktop || repo !== undefined
      ? []
      : within(
          'form.repo-form',
          `label[for="repo-path"] "${P.repo.path}"`,
          `input[id="repo-path"][placeholder="${P.repo.pathExample}"][value="${typed}"]`,
          `button.secondary[type="submit"]${off(busy || !typed.trim())} "${P.repo.associate}"`,
        );
  const buttons = [
    desktop ? [`button.small${stuck} "${repo === undefined ? P.repo.pick : P.repo.change}"`] : [],
    repo === undefined ? [] : [`button.small${stuck} "${P.repo.remove}"`],
  ];
  return titled('repo', P.repo.title, ...chosen, form, within('div.row', ...buttons), ask ? [] : alertOf(told), ask ?? []);
}

export const askOf = (P: Said, path: string, folder: string, lines: Lines, { told, busy }: { told?: string; busy?: boolean } = {}) =>
  within(
    'dialog.dialog[aria-labelledby="repo-ask-title"][aria-describedby="repo-ask-readers"][open=""]',
    within(
      'div.dialog-form',
      within('h2[id="repo-ask-title"]', `"${P.ask.title[0]}"`, `span.mono "${folder}"`, `"${P.ask.title[1]}"`),
      `p.repo-path.mono "${path}"`,
      within('div[id="repo-ask-readers"]', ...lines),
      alertOf(told),
      within('div.row', `button.primary[type="button"]${off(busy)} "${P.ask.use}"`, `button.secondary[type="button"][data-initial-focus="true"] "${P.cancel}"`),
    ),
  );

export function rulesBlock(P: Said, { limit = '6', unlimited, busy, told }: { limit?: string; unlimited?: boolean; busy?: boolean; told?: string } = {}): Lines {
  return titled(
    'rules',
    P.rules.title,
    `label[for="rule-responders"] "${P.rules.responders}"`,
    within(`select[id="rule-responders"]${off(busy)}`, option('mentioned', P.rules.mentioned), option('all', P.rules.all)),
    `label[for="rule-limit"] "${P.rules.limit}"`,
    `input[id="rule-limit"][type="number"][min="1"][max="30"]${off(unlimited)}[value="${limit}"]`,
    within('label.rule-check', `input[type="checkbox"][aria-describedby="rule-unlimited-help"]${off(busy)}${unlimited ? ON : ''}`, `"${P.rules.unlimited}"`),
    `p.muted[id="rule-unlimited-help"] "${P.rules.unlimitedHelp}"`,
    alertOf(told),
  );
}

export function mesaBlock(P: Said, { agents = AGENTS, lifts, unlimited, busy, told }: { agents?: Agents; lifts?: boolean; unlimited?: boolean; busy?: boolean; told?: string } = {}): Lines {
  return titled(
    'mesa-rules',
    P.mesa.title,
    `label[for="mesa-spokesperson"] "${P.mesa.spokesperson}"`,
    within(`select[id="mesa-spokesperson"][aria-describedby="mesa-spokesperson-help"]${off(busy)}`, option('', P.mesa.noSpokesperson), ...agents.map(([id, name]) => option(id, name))),
    `p.muted[id="mesa-spokesperson-help"] "${P.mesa.spokespersonHelp}"`,
    within('label.rule-check', `input[type="checkbox"][aria-describedby="rule-metasala-help"]${off(busy || unlimited)}${lifts ? ON : ''}`, `"${P.mesa.liftsLimit}"`),
    `p.muted[id="rule-metasala-help"] "${P.mesa.liftsLimitHelp}"`,
    alertOf(told),
  );
}

export function alertsBlock(P: Said, { busy, told }: { busy?: boolean; told?: string } = {}): Lines {
  return titled(
    'alerts',
    P.alerts.title,
    `label[for="alert-level"] "${P.alerts.level}"`,
    within(`select[id="alert-level"][aria-describedby="alert-level-help"]${off(busy)}`, option('all', P.alerts.all), option('needed', P.alerts.needed), option('never', P.alerts.never)),
    `p.muted[id="alert-level-help"] "${P.alerts.help}"`,
    alertOf(told),
  );
}
