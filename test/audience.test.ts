import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setLanguage } from '../src/shared/texts/index.ts';
import type { ExternalPresence, Participant } from '../src/shared/types.ts';
import { describeChip, describeQuiet, describeRecipients } from '../src/web/audience.ts';
import { describePresence } from '../src/web/presence.ts';

const NOW = Date.parse('2026-12-19T12:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const agent = (name: string, presence?: ExternalPresence): Participant => ({
  id: name, name, adapter: presence ? 'external' : 'codex', model: null, color: null, muted: false, role: null, ...(presence && { presence }),
});

test('la actividad se dice en la unidad que corresponde', () => {
  const said = (minutes: number) => describePresence({ waiting: false, lastContactAt: ago(minutes) }, NOW);
  assert.equal(describePresence({ waiting: true, lastContactAt: ago(9) }, NOW), 'Escuchando');
  assert.equal(describePresence({ waiting: false, lastContactAt: null }, NOW), 'Sin escuchar, sin actividad registrada');
  assert.equal(said(0.5), 'Sin escuchar, última actividad hace menos de 1 min');
  assert.equal(said(-1), 'Sin escuchar, última actividad hace menos de 1 min');
  assert.equal(said(1), 'Sin escuchar, última actividad hace 1 min');
  assert.equal(said(3), 'Sin escuchar, última actividad hace 3 min');
  assert.equal(said(59), 'Sin escuchar, última actividad hace 59 min');
  assert.equal(said(60), 'Sin escuchar, última actividad hace 1 h');
  assert.equal(said(150), 'Sin escuchar, última actividad hace 2 h');
  assert.equal(said(24 * 60), 'Sin escuchar, última actividad hace 1 día');
  assert.equal(said(72 * 60), 'Sin escuchar, última actividad hace 3 días');
});

test('la actividad se dice en el idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const said = (minutes: number) => describePresence({ waiting: false, lastContactAt: ago(minutes) }, NOW);
  assert.equal(describePresence({ waiting: true, lastContactAt: ago(9) }, NOW), 'Listening');
  assert.equal(describePresence({ waiting: false, lastContactAt: null }, NOW), 'Not listening, no recorded activity');
  assert.deepEqual([0.5, 3, 59, 150, 24 * 60, 72 * 60].map(said), [
    'Not listening, last active less than 1 min ago',
    'Not listening, last active 3 min ago',
    'Not listening, last active 59 min ago',
    'Not listening, last active 2 h ago',
    'Not listening, last active 1 day ago',
    'Not listening, last active 3 days ago',
  ]);
});

test('avisa si a quien le das la palabra no está escuchando', () => {
  const ana = agent('Ana');
  const vigia = agent('Vigia', { waiting: false, lastContactAt: ago(6) });
  const dm = agent('DM', { waiting: false, lastContactAt: null });
  const visual = agent('Visual', { waiting: false, lastContactAt: ago(4) });
  const eva = agent('Eva', { waiting: true, lastContactAt: ago(60) });
  const all = [ana, vigia, dm, visual, eva];
  const quiet = (called: Participant[], mentioned: Participant[] = []) =>
    describeQuiet(all, called.map(({ id }) => id), mentioned.map(({ id }) => id), NOW);

  assert.equal(quiet([vigia], [vigia]), 'Vigia no está escuchando. Si no contesta, pedile en su chat que vuelva a leer la sala.');
  assert.match(quiet([vigia, dm], [vigia, dm])!, /^Vigia y DM no están escuchando\. Si no contestan/);
  assert.equal(quiet([visual], [visual]), null);
  assert.equal(quiet([eva], [eva]), null);
  assert.equal(quiet([ana], [ana]), null);
  assert.equal(quiet(all), null);
  assert.match(quiet(all, [dm])!, /^DM no está escuchando/);
  assert.match(quiet([vigia, dm])!, /^Vigia y DM/);
});

test('avisa si así no responde nadie', () => {
  const [ana, beto] = [agent('Ana'), agent('Beto')];
  const muted = (one: Participant) => ({ ...one, muted: true });
  const person: Participant = { ...agent('Nico'), adapter: 'human' };
  const said = (participants: Participant[]) => describeQuiet([person, ...participants], [], [], NOW);
  assert.equal(said([ana, muted(beto)]), 'Así no responde nadie. Tocá un nombre para darle la palabra.');
  assert.equal(said([muted(ana)]), 'Así no responde nadie: Ana está en silencio.');
  assert.equal(said([muted(ana), muted(beto)]), 'Así no responde nadie: los agentes están en silencio.');
  assert.equal(said([]), null, 'sin agentes lo dice la sala');
});

test('en poco lugar nombra a los primeros y cuenta el resto', () => {
  assert.equal(describeRecipients(['Ana']), 'Le das la palabra a Ana');
  assert.equal(describeRecipients(['Ana', 'Beto', 'Eva']), 'Le das la palabra a Ana, Beto y Eva');
  assert.equal(describeRecipients(['Ana', 'Beto', 'Eva', 'Dora']), 'Le das la palabra a Ana, Beto y 2 más');
});

test('cada nombre explica por qué le das la palabra', () => {
  const said = (over: Partial<Parameters<typeof describeChip>[0]>, responders: 'all' | 'mentioned' = 'mentioned') =>
    describeChip({
      room: { rules: { responders, maxAgentMessagesPerRound: 6, unlimited: false, metasalaLiftsLimit: false } },
      agent: { name: 'Ana', adapter: 'codex', muted: false }, mentioned: false, blind: false, anyMentioned: false, ...over,
    });
  assert.equal(said({}), 'Darle la palabra a Ana. También podés escribir @Ana');
  assert.equal(said({ mentioned: true, anyMentioned: true }), 'Ya le das la palabra. Para quitarla, borrá su @');
  assert.equal(said({}, 'all'), 'Responden todos. Tocá el nombre o escribí @Ana para que responda solo Ana');
  assert.equal(said({ mentioned: true, anyMentioned: true }, 'all'), 'Responden solo los que mencionás. Si no mencionás a nadie, responden todos');
  assert.equal(said({ anyMentioned: true }, 'all'), 'Darle la palabra a Ana. También podés escribir @Ana');
  assert.equal(said({ blind: true }, 'all'), 'A ciegas responden todos los agentes de la app');
  assert.equal(said({ blind: true, anyMentioned: true }, 'all'), 'Darle la palabra a Ana. También podés escribir @Ana');
  assert.equal(said({ blind: true, agent: { name: 'DM', adapter: 'external', muted: false } }), 'A ciegas responden solo los agentes de la app');
  assert.equal(said({ agent: { name: 'Ana', adapter: 'codex', muted: true } }, 'all'), 'Ana está en silencio');
});

test('en inglés dice lo mismo, con las palabras del glosario', (t) => {
  t.after(() => setLanguage('es'));
  setLanguage('en');
  const away = { waiting: false, lastContactAt: null };
  const [vigia, dm] = [agent('Vigia', away), agent('DM', away)];
  const muted = (one: Participant) => ({ ...one, muted: true });
  const quiet = (all: Participant[], called: Participant[] = []) => describeQuiet(all, called.map(({ id }) => id), called.map(({ id }) => id), NOW);
  assert.equal(quiet([vigia, dm], [vigia]), "Vigia isn't listening. If it doesn't answer, ask it in its chat to read the room again.");
  assert.equal(quiet([vigia, dm], [vigia, dm]), "Vigia and DM aren't listening. If they don't answer, ask them in their chats to read the room again.");
  assert.equal(quiet([vigia, dm]), 'No agents will answer this message. Click a name to give it the floor.');
  assert.equal(quiet([muted(vigia)]), 'No agents will answer this message: Vigia is muted.');
  assert.equal(quiet([muted(vigia), muted(dm)]), "No agents will answer this message: they're all muted.");
  assert.equal(describeRecipients(['Ana']), "You're giving the floor to Ana");
  assert.equal(describeRecipients(['Ana', 'Beto', 'Eva', 'Dora']), "You're giving the floor to Ana, Beto, and 2 more");
  const rules = { responders: 'all', maxAgentMessagesPerRound: 6, unlimited: false, metasalaLiftsLimit: false } as const;
  const chip = (mentioned: boolean) => describeChip({ room: { rules }, agent: { name: 'Ana', adapter: 'codex', muted: false }, mentioned, blind: false, anyMentioned: mentioned });
  assert.equal(chip(false), 'All agents answer. Click the name or type @Ana if you want only Ana to answer');
  assert.equal(chip(true), "Only the agents you mention answer. If you don't mention any, they all do");
});
