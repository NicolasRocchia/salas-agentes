import assert from 'node:assert/strict';
import test from 'node:test';
import { HUMAN_ID } from '../src/server/db.ts';
import type { Room } from '../src/shared/types.ts';
import { connect, startApp, until } from './helpers.ts';

test('una sala no abierta avisa de mensajes y menciones sin enviar su conversación', async (t) => {
  const { app, rooms, agents, host } = await startApp(t);
  const visible = rooms.create('Abierta');
  const background = rooms.create('Sin abrir');
  const agent = agents.idByToken(agents.create('Revisor').token)!;
  rooms.join(background.id, agent);
  rooms.postMessage({ roomId: background.id, author: HUMAN_ID, body: 'Revisá esto.' });

  const tab = await connect(t, app, host);
  tab.subscribe(visible.id);
  await until(() => tab.events().length === 1);
  const updates = () => tab.received.flatMap((message) =>
    message.type === 'room' && message.room.id === background.id ? [message.room] : []);
  const latest = () => updates().at(-1)!;

  const mentioned = rooms.postMessage({
    roomId: background.id, author: agent, body: '@Nico, encontré un detalle.', clientId: 'first',
  }).event;
  await until(() => latest()?.lastMentionSeq === mentioned.seq);
  assert.equal(latest().lastMessageSeq, mentioned.seq);
  assert.ok(tab.events().every((event) => event.roomId === visible.id));

  const plain = rooms.postMessage({ roomId: background.id, author: agent, body: 'Sigo revisando.' }).event;
  await until(() => latest()?.lastMessageSeq === plain.seq);
  assert.equal(latest().lastMentionSeq, mentioned.seq);

  const reply = rooms.postMessage({ roomId: background.id, author: HUMAN_ID, body: 'Gracias.' }).event;
  rooms.addNotice(background.id, 'Un aviso que menciona a @Nico.');
  // Cambiar la suscripción sirve de barrera: confirma que llegaron los avisos anteriores.
  tab.subscribe(background.id);
  await until(() => tab.events().some((event) => event.seq === reply.seq));
  assert.equal(latest().lastMessageSeq, plain.seq);
  assert.equal(latest().lastMentionSeq, mentioned.seq);
  assert.equal(tab.events().filter((event) => event.seq === mentioned.seq).length, 1);

  const response = await app.inject({ method: 'GET', url: '/api/rooms', headers: { host } });
  const restored = response.json<Room[]>().find(({ id }) => id === background.id)!;
  assert.equal(restored.lastMessageSeq, plain.seq);
  assert.equal(restored.lastMentionSeq, mentioned.seq);
});
