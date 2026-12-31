import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage, textsOf, type Language } from '../src/shared/texts/index.ts';
import { setUp, type FakeTurn, type Json } from './moderator-setup.ts';

const INIT = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'pruebas', version: '1' } };

async function ask(url: string, token: string, method: string, params?: Json): Promise<Json> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params && { params }) }),
  });
  const text = await response.text();
  return JSON.parse(/^data: (\{.*)$/m.exec(text)?.[1] ?? text).result;
}

const descriptionsIn = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(descriptionsIn);
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) => (key === 'description' && typeof value === 'string' ? [value] : descriptionsIn(value)));
};

const served = async (url: string, token: string) => ({
  instructions: (await ask(url, token, 'initialize', INIT)).instructions as string,
  described: descriptionsIn((await ask(url, token, 'tools/list')).tools),
});

test('las instrucciones, las tools y sus campos salen en el idioma de la instalación para quien entra por su cuenta, para un invitado y para el agente que lanza la app', async (t) => {
  t.after(() => setLanguage('es'));
  const { origin, agents, room, adapter, addAgent, say, ended } = await setUp(t);
  const url = `${origin}/mcp`;
  const external = agents.create('Externo').token;
  const guest = agents.createGuest('Otra', room.id).token;
  addAgent('Ana');
  let turns = 0;
  const inTurn = async () => {
    let seen: (Awaited<ReturnType<typeof served>> & { next: string }) | undefined;
    adapter.scripts.push(async (turn: FakeTurn) => {
      const listed = await served(turn.request.mcpUrl, turn.request.token);
      seen = { ...listed, next: (await turn.say('listo')).next };
    });
    say('@Ana dale');
    await ended(++turns);
    assert.ok(seen);
    return seen;
  };
  const inLanguage = async (language: Language) => {
    setLanguage(language);
    return { external: await served(url, external), guest: await served(url, guest), turn: await inTurn() };
  };
  const spanish = await inLanguage('es');
  const english = await inLanguage('en');

  for (const [seen, language] of [[spanish, 'es'], [english, 'en']] as const) {
    const { instructions, replies } = textsOf(language).forAgents;
    assert.deepEqual(
      [seen.external.instructions, seen.guest.instructions, seen.turn.instructions],
      [instructions.external, instructions.guest, instructions.turn],
    );
    assert.equal(seen.turn.next, replies.answered);
  }
  assert.match(english.external.instructions, /^Rooms where people and AI agents talk\./);
  for (const who of ['external', 'guest', 'turn'] as const) {
    assert.ok(spanish[who].described.length > 10, who);
    assert.equal(english[who].described.length, spanish[who].described.length, who);
    assert.deepEqual(
      english[who].described.filter((text) => spanish[who].described.includes(text)),
      [],
      `${who}: una descripción sale igual en los dos idiomas`,
    );
  }
});
