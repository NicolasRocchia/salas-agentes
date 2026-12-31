import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setLanguage, type InstallLanguage } from '../src/shared/texts/index.ts';
import type { RoomRules } from '../src/shared/types.ts';
import { until } from './helpers.ts';
import { setUp } from './moderator-setup.ts';

type Told = [type: string, body: string];

async function inRoom(t: TestContext) {
  const set = await setUp(t);
  const { agents, rooms, room } = set;
  const ana = set.addAgent('Ana');
  const beto = set.addAgent('Beto');
  const external = agents.idByToken(agents.create('Externo').token)!;
  rooms.join(room.id, external);
  const told = (...kinds: string[]) =>
    rooms
      .eventsSince(room.id, 0)
      .filter(({ type }) => kinds.includes(type))
      .map(({ type, body }): Told => [type, body!]);
  return { ...set, ana, beto, external, told };
}

async function rulesTold(t: TestContext): Promise<Told[]> {
  const { rooms, room, moderator, adapter, external, say, ended, told } = await inRoom(t);
  const rule = (changes: Partial<RoomRules>) => moderator.setRules(room.id, changes, 'window');
  const post = (body: string) => rooms.postMessage({ roomId: room.id, author: external, body, clientId: crypto.randomUUID() });

  rule({ responders: 'all' });
  rule({ responders: 'mentioned' });
  rule({ metasalaLiftsLimit: true });
  rule({ metasalaLiftsLimit: false });
  rule({ unlimited: true, maxAgentMessagesPerRound: 1 });
  rule({ unlimited: false });
  rule({ maxAgentMessagesPerRound: 3 });
  rule({ unlimited: true });
  rule({ maxAgentMessagesPerRound: 2 });
  rule({ unlimited: false, maxAgentMessagesPerRound: 4 });
  rule({ responders: 'all', unlimited: true, metasalaLiftsLimit: true, maxAgentMessagesPerRound: 1 });
  rule({ responders: 'mentioned', metasalaLiftsLimit: false });

  say('@Externo hola');
  post('uno');
  post('dos');
  rule({ unlimited: false });
  assert.throws(() => post('tres'), { code: 'post_limit' });
  rule({ maxAgentMessagesPerRound: 5 });

  say('@Externo otra');
  post('cuatro');
  rule({ maxAgentMessagesPerRound: 1 });
  assert.throws(() => post('cinco'), { code: 'post_limit' });
  rooms.setPaused(room.id, true);
  rule({ unlimited: true });
  rooms.setPaused(room.id, false);

  let finish = () => {};
  adapter.scripts.push(
    async (turn) => void (await turn.say('primera')),
    async (turn) => {
      await new Promise<void>((resolve) => (finish = resolve));
      await turn.say('segunda');
    },
  );
  rooms.postMessage({ roomId: room.id, author: 'human', body: '¿Qué opinan?', clientId: crypto.randomUUID(), blind: true });
  await until(() => adapter.turns.length === 2);
  rule({ unlimited: false });
  finish();
  await ended(2);

  return told('rules', 'pause', 'resume');
}

test('cada aviso de las reglas y del tope de la ronda queda entero en el registro', async (t) => {
  const uncapped = 'Sin tope: los agentes pueden seguir sin esperarte hasta que pauses, detengas o vuelvas a poner el tope.';
  assert.deepEqual(await rulesTold(t), [
    ['rules', 'Cada mensaje tuyo convoca a todos por turnos, salvo que menciones a alguien.'],
    ['rules', 'Responde solo el mencionado.'],
    ['rules', 'Con la ronda llena, los agentes igual responden a lo que baje de la mesa.'],
    ['rules', 'Con la ronda llena, los agentes esperan a que escribas para responder a lo que baje de la mesa.'],
    ['rules', `${uncapped} El máximo de mensajes de agentes antes de esperarte pasó de 6 a 1, para cuando vuelvas a poner el tope.`],
    ['rules', 'Volvió el tope: la sala te espera después de 1 mensaje de agentes.'],
    ['rules', 'El máximo de mensajes de agentes antes de esperarte pasó de 1 a 3.'],
    ['rules', uncapped],
    ['rules', 'El máximo de mensajes de agentes antes de esperarte pasó de 3 a 2, para cuando vuelvas a poner el tope.'],
    ['rules', 'Volvió el tope: la sala te espera después de 4 mensajes de agentes.'],
    [
      'rules',
      `Cada mensaje tuyo convoca a todos por turnos, salvo que menciones a alguien. ${uncapped} Con la ronda llena, los agentes igual responden a lo que baje de la mesa. El máximo de mensajes de agentes antes de esperarte pasó de 4 a 1, para cuando vuelvas a poner el tope.`,
    ],
    ['rules', 'Responde solo el mencionado. Con la ronda llena, los agentes esperan a que escribas para responder a lo que baje de la mesa.'],
    ['rules', 'Volvió el tope: la sala te espera después de 1 mensaje de agentes. Esta ronda ya llegó a ese número: el próximo agente espera a que escribas.'],
    ['pause', 'Los agentes llegaron al tope de la ronda: 1.'],
    ['rules', 'El máximo de mensajes de agentes antes de esperarte pasó de 1 a 5. La sala ya no espera que escribas.'],
    ['rules', 'El máximo de mensajes de agentes antes de esperarte pasó de 5 a 1. Esta ronda ya llegó a ese número: el próximo agente espera a que escribas.'],
    ['pause', 'Los agentes llegaron al tope de la ronda: 1.'],
    ['pause', 'Sala en pausa.'],
    ['rules', `${uncapped} Cuando reanudes, la sala sigue.`],
    ['resume', 'Fin de la pausa.'],
    ['rules', 'Volvió el tope: la sala te espera después de 1 mensaje de agentes. Esta ronda ya llegó a ese número: cuando termine la ronda a ciegas, el próximo agente espera a que escribas.'],
  ]);
});

test('con la instalación en inglés, cada aviso de las reglas y del tope de la ronda queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const uncapped = 'No cap: the agents can keep going without waiting for you until you pause, stop, or set the cap again.';
  assert.deepEqual(await rulesTold(t), [
    ['rules', 'Each of your messages gives every agent the floor, one after another, unless you mention one.'],
    ['rules', 'Only agents that are mentioned answer.'],
    ['rules', 'With the round full, the agents still answer what comes down from the table.'],
    ['rules', 'With the round full, the agents wait for you to write before they answer what comes down from the table.'],
    ['rules', `${uncapped} The maximum number of messages from the agents before they wait for you went from 6 to 1, for when you set the cap again.`],
    ['rules', 'The cap is back: the room waits for you after 1 message from the agents.'],
    ['rules', 'The maximum number of messages from the agents before they wait for you went from 1 to 3.'],
    ['rules', uncapped],
    ['rules', 'The maximum number of messages from the agents before they wait for you went from 3 to 2, for when you set the cap again.'],
    ['rules', 'The cap is back: the room waits for you after 4 messages from the agents.'],
    [
      'rules',
      `Each of your messages gives every agent the floor, one after another, unless you mention one. ${uncapped} With the round full, the agents still answer what comes down from the table. The maximum number of messages from the agents before they wait for you went from 4 to 1, for when you set the cap again.`,
    ],
    ['rules', 'Only agents that are mentioned answer. With the round full, the agents wait for you to write before they answer what comes down from the table.'],
    ['rules', 'The cap is back: the room waits for you after 1 message from the agents. This round has already reached that number: the next agent waits for you to write.'],
    ['pause', "The agents reached the round's cap: 1."],
    ['rules', 'The maximum number of messages from the agents before they wait for you went from 1 to 5. The room is no longer waiting for you to write.'],
    ['rules', 'The maximum number of messages from the agents before they wait for you went from 5 to 1. This round has already reached that number: the next agent waits for you to write.'],
    ['pause', "The agents reached the round's cap: 1."],
    ['pause', 'Room paused.'],
    ['rules', `${uncapped} When you resume, the room continues.`],
    ['resume', 'Room resumed.'],
    ['rules', 'The cap is back: the room waits for you after 1 message from the agents. This round has already reached that number: once the blind round is over, the next agent waits for you to write.'],
  ]);
});

const REPO = 'C:\\Salas\\repo';

async function repoTold(t: TestContext): Promise<Told[]> {
  const { rooms, room, moderator, ana, external, told } = await inRoom(t);
  moderator.setRepo(room.id, REPO);
  moderator.setEditor(room.id, ana);
  moderator.setEditor(room.id, null);
  rooms.setReadsRepo(room.id, external, false);
  rooms.setReadsRepo(room.id, external, true);
  moderator.setRepo(room.id, null);
  return told('repo');
}

test('cada aviso del acceso al repo queda entero en el registro', async (t) => {
  assert.deepEqual(await repoTold(t), [
    ['repo', `Los agentes pueden leer el repo ${REPO}. A los que se conectaron por su cuenta les podés quitar la lectura.`],
    ['repo', 'Ana puede editar una copia del repo. Nada llega a tu carpeta hasta que lo apliques.'],
    ['repo', 'Ningún agente puede editar el repo: quedó en solo lectura.'],
    ['repo', 'Externo ya no puede leer el repo.'],
    ['repo', 'Externo puede leer el repo.'],
    ['repo', 'Los agentes ya no pueden leer el repo.'],
  ]);
});

test('con la instalación en inglés, cada aviso del acceso al repo queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  assert.deepEqual(await repoTold(t), [
    ['repo', `The agents can read the repo ${REPO}. You can stop the ones connected on their own from reading it.`],
    ['repo', 'Ana can edit a copy of the repo. Nothing reaches your folder until you apply it.'],
    ['repo', 'No agent can edit the repo: it is now read-only.'],
    ['repo', 'Externo can no longer read the repo.'],
    ['repo', 'Externo can read the repo.'],
    ['repo', 'The agents can no longer read the repo.'],
  ]);
});

async function tableTold(t: TestContext): Promise<Told[]> {
  const { agents, rooms, room, ana, beto, told } = await inRoom(t);
  rooms.join(room.id, agents.createGuest('Mesa', room.id, true).id);
  const proposes = (agent: string, text: string) => rooms.proposeRaise(room.id, agent, text).seq;
  rooms.setSpokesperson(room.id, ana);
  rooms.declineRaise(room.id, proposes(ana, 'Uno'));
  proposes(ana, 'Dos');
  rooms.setSpokesperson(room.id, beto);
  proposes(beto, 'Tres');
  proposes(beto, 'Cuatro');
  rooms.setSpokesperson(room.id, null);
  rooms.setSpokesperson(room.id, ana);
  rooms.setSpokesperson(room.id, null);
  return told('rules', 'raise_decline');
}

test('cada aviso del vocero y de las propuestas para la mesa queda entero en el registro', async (t) => {
  const spokesperson = (name: string) => `${name} es el vocero: propone textos para la mesa. Nada sube sin que lo mandes vos.`;
  assert.deepEqual(await tableTold(t), [
    ['rules', spokesperson('Ana')],
    ['raise_decline', 'Descartaste la propuesta de Ana para la mesa.'],
    ['rules', `${spokesperson('Beto')} La propuesta que estaba pendiente quedó descartada.`],
    ['rules', 'La sala no tiene vocero: a la mesa solo sube lo que escribís vos. Las propuestas que estaban pendientes quedaron descartadas.'],
    ['rules', spokesperson('Ana')],
    ['rules', 'La sala no tiene vocero: a la mesa solo sube lo que escribís vos.'],
  ]);
});

test('con la instalación en inglés, cada aviso del vocero y de las propuestas para la mesa queda escrito en inglés', async (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const spokesperson = (name: string) => `${name} is the spokesperson: it proposes messages for the table. Nothing goes up unless you send it.`;
  assert.deepEqual(await tableTold(t), [
    ['rules', spokesperson('Ana')],
    ['raise_decline', "You discarded Ana's proposal for the table."],
    ['rules', `${spokesperson('Beto')} The pending proposal was discarded.`],
    ['rules', 'The room has no spokesperson: only what you write goes up to the table. The pending proposals were discarded.'],
    ['rules', spokesperson('Ana')],
    ['rules', 'The room has no spokesperson: only what you write goes up to the table.'],
  ]);
});

async function declinedWithoutProposer(t: TestContext, language: InstallLanguage): Promise<string> {
  setLanguage(language);
  const { agents, rooms, room, db, ana } = await inRoom(t);
  rooms.join(room.id, agents.createGuest('Mesa', room.id, true).id);
  rooms.setSpokesperson(room.id, ana);
  const { seq } = rooms.proposeRaise(room.id, ana, 'Uno');
  db.prepare('DELETE FROM room_agents WHERE room_id = ? AND agent_id = ?').run(room.id, ana);
  rooms.declineRaise(room.id, seq);
  return rooms.eventsSince(room.id, 0).at(-1)!.body!;
}

test('si quien propuso ya no figura en la sala, el aviso del descarte lo dice sin nombrarlo, en el idioma de la instalación', async (t) => {
  t.after(() => setLanguage('es'));
  assert.equal(await declinedWithoutProposer(t, 'es'), 'Descartaste la propuesta de un agente para la mesa.');
  assert.equal(await declinedWithoutProposer(t, 'en'), "You discarded an agent's proposal for the table.");
});
