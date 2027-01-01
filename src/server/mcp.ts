import type { IncomingMessage, ServerResponse } from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import manifest from '../../package.json' with { type: 'json' };
import { MAX_COMMAND_CHARS, MAX_COMMIT_CHARS, MAX_MESSAGE_CHARS, type StepTool } from '../shared/types.ts';
import { forAgents } from './agentText.ts';
import { SHELL_NAME } from './command.ts';
import { MAX_ASK_CHARS } from './asks.ts';
import { MAX_ATTACHMENTS } from './attachments.ts';
import { MAX_NOTE_CHARS } from './changes-mark.ts';
import { describeAsk, describeEvents, describeRun, kindOf } from './describe.ts';
import { MAX_NAME_CHARS, type Agents } from './agents.ts';
import type { Documents } from './documents.ts';
import { refusal } from './errors.ts';
import type { Invitations } from './invitations.ts';
import { MESA_PROTOCOL } from '../shared/network.ts';
import { nameKey } from '../shared/names.ts';
import { sentences } from './recordText.ts';
import type { RepoEditor } from './repo-edit.ts';
import { asRepoPath, MAX_FILE_BYTES, type Repos } from './repo.ts';
import { ENVELOPE_BYTES, fitText, MAX_RESPONSE_BYTES } from './response.ts';
import { MAX_DOCUMENT_CHARS } from './sections.ts';
import { MAX_RAISE_CHARS, requireNotBlind, requireOpen, type Page, type RepoAccess, type RepoUse, type Rooms, type Turn } from './rooms.ts';
import type { Runs } from './runs.ts';
import { answer, answerImage } from './tool-result.ts';
import { dueNotice, WaitTasks, type Entrance } from './wait-tasks.ts';

const SERVER_INFO = { name: 'salas', version: manifest.version };
const DEFAULT_WAIT_SECONDS = 50;
const MAX_WAIT_SECONDS = 600;
// Claude Code guarda en un archivo las respuestas largas, y en un turno no tiene con qué abrirlo.
const LONG_RESULT = { 'anthropic/maxResultSizeChars': 500_000 };

const GUEST_SEES = new Set(['message', 'join', 'leave', 'pause', 'resume']);
const GUEST_MAX_BODY_CHARS = MAX_RAISE_CHARS;
const GUEST_WINDOW_MS = 60_000;
const GUEST_CALLS_PER_MINUTE = 120;
const GUEST_SENDS_PER_MINUTE = 20;
// Entre todos los invitados de una sala: menos de lo que un puente baja por minuto, y un tope a lo que ocupa.
const GUEST_ROOM_SENDS_PER_MINUTE = 30;
const GUEST_ROOM_CHARS_PER_HOUR = 600_000;
const HOUR_MS = 3_600_000;
const GUEST_MAX_WAITS = 2;

function sharedFields() {
  const { fields: t, missing } = forAgents();
  const room = z.string().min(1).describe(t.room);
  const key = z.string().optional().describe(t.key);
  const section = z.string().min(1).max(200).describe(t.section);
  const reason = z.string().max(300).regex(/\S/, missing.reason).describe(t.reason);
  return {
    room,
    key,
    waitInput: z.object({
      room,
      key,
      timeout: z.number().min(0).max(MAX_WAIT_SECONDS).optional().describe(t.waitTimeout),
      until: z.iso.datetime({ offset: true }).optional().describe(t.waitUntil),
    }),
    body: z.string().max(MAX_MESSAGE_CHARS).regex(/\S/, missing.body).describe(t.body),
    mentions: z.array(z.string()).optional().describe(t.mentions),
    ask: z.string().optional().describe(t.ask({ max: MAX_ASK_CHARS })),
    askSeq: z.number().int().min(1).describe(t.askSeq),
    since: z.number().int().min(0).describe(t.since),
    raiseText: z.string().max(MAX_RAISE_CHARS).regex(/\S/, missing.raiseText).describe(t.raiseText),
    attachmentId: z.string().min(1).max(64).describe(t.attachmentId),
    section,
    patchFields: {
      section,
      content: z.string().max(MAX_DOCUMENT_CHARS).describe(t.sectionContent),
      revision: z.string().optional().describe(t.sectionRevision),
      reason,
    },
    repoPath: z.string().min(1).max(1_000).describe(t.repoPath),
    repoRevision: z.string().describe(t.repoRevision),
    repoReason: reason,
    fileText: z.string().max(MAX_FILE_BYTES),
    repoFolder: z.string().max(1_000).optional().describe(t.repoFolder),
    repoCursor: z.string().max(1_100).optional().describe(t.repoCursor),
  };
}

type Fields = ReturnType<typeof sharedFields>;
// Un externo dice en cada llamada en qué sala está y quién es; un turno ya lo sabe.
type Who = Pick<Fields, 'room' | 'key'>;
type AccessOf = (from: { room: string; key?: string | undefined }, use: RepoUse) => RepoAccess;

export type Caller = { token: string | null } | { turn: Turn };

interface McpOptions {
  agents: Agents;
  rooms: Rooms;
  documents: Documents;
  repos: Repos;
  editor: RepoEditor;
  runs: Runs;
  invitations: Invitations;
  entrance?: Entrance;
}

// Un solo cupo para todas las entradas: quien llega por más de una no lo multiplica. En memoria: al reiniciar se recupera entero.
const guestCalls = new Map<string, { at: number; cost: number }[]>();
const guestWaits = new Map<string, number>();
type GuestQuota = 'guest_asked_too_fast' | 'guest_sent_too_fast' | 'guest_room_sent_too_fast' | 'guest_room_text_full';
const spend = (key: string, max: number, problem: GuestQuota, cost = 1, windowMs = GUEST_WINDOW_MS) => {
  const now = Date.now();
  const recent = (guestCalls.get(key) ?? []).filter(({ at }) => now - at < windowMs);
  if (recent.reduce((total, spent) => total + spent.cost, 0) + cost > max) throw refusal(429, problem);
  guestCalls.set(key, [...recent, { at: now, cost }]);
};

export function createMcpEndpoint({ agents, rooms, documents, repos, editor, runs, invitations, entrance = 'local' }: McpOptions) {
  const closing = new AbortController();
  const waitTasks = new WaitTasks({ agents, rooms, entrance });

  const describePage = (roomId: string, agentId: string, page: Page) => ({
    events: describeEvents(rooms.everyone(roomId), agentId, page.events),
    next_cursor: page.nextCursor,
    has_more: page.hasMore,
  });

  const describeReading = (roomId: string, agentId: string, page: Page) => {
    const ask = rooms.askForExternal(roomId, agentId);
    return { ...describePage(roomId, agentId, page), ...(ask && { open_ask: describeAsk(ask) }) };
  };

  // El paso se anota cuando la herramienta ya salió bien: lo que se rechaza no es algo que el agente haya hecho.
  const noting = async <T>(access: RepoAccess, tool: StepTool, target: string | null, work: () => T | Promise<T>): Promise<T> => {
    let result: T;
    try {
      result = await work();
    } catch (error) {
      // El motivo de un rechazo también habla del repo: no lo recibe quien perdió el acceso mientras se preparaba.
      requireOpen(access);
      throw error;
    }
    rooms.noteStep(access, { tool, target });
    return result;
  };

  const createTurnServer = (turn: Turn) => {
    const say = forAgents();
    const fields = sharedFields();
    const { body, mentions, ask, askSeq, since, raiseText, attachmentId, section, patchFields, repoPath } = fields;
    const server = new McpServer(SERVER_INFO, { instructions: say.instructions.turn });

    server.registerTool(
      'send',
      {
        description: say.tools.turnSend,
        inputSchema: z.object({
          body,
          mentions,
          ask,
          attachments: z
            .array(z.strictObject({ path: repoPath }))
            .min(1)
            .max(MAX_ATTACHMENTS)
            .optional()
            .describe(say.fields.attachments({ max: MAX_ATTACHMENTS })),
        }),
      },
      ({ body, mentions, ask, attachments }) =>
        answer(async () => {
          const afford = (bytes: number) => rooms.attachments.requireUpload(turn.agentId, bytes);
          const images = attachments && (await repos.images(turn, attachments.map(({ path }) => path), afford));
          const { seq } = rooms.answerTurn(turn, {
            body,
            ...(mentions && { mentions }),
            ...(ask !== undefined && { ask }),
            ...(images && { images }),
          });
          rooms.noteStep(turn, { tool: 'send', target: null });
          return { seq, next: say.replies.answered };
        }),
    );

    server.registerTool(
      'pass',
      {
        description: say.tools.turnPass,
        inputSchema: z.object({}),
      },
      () =>
        answer(() => {
          rooms.passTurn(turn);
          rooms.noteStep(turn, { tool: 'pass', target: null });
          return { next: say.replies.passed };
        }),
    );

    if (rooms.find(turn.roomId).spokesperson === turn.agentId) {
      server.registerTool('mesa_propose', { description: say.tools.mesaPropose, inputSchema: z.object({ text: raiseText }) }, ({ text }) =>
        answer(() => {
          requireOpen(turn);
          requireNotBlind(turn);
          if (turn.answered || turn.passed) throw refusal(409, 'raise_request_turn_over');
          rooms.proposeRaise(turn.roomId, turn.agentId, text, turn.id);
          rooms.noteStep(turn, { tool: 'mesa_propose', target: null });
          return { next: say.replies.raiseProposed };
        }),
      );
    }

    server.registerTool(
      'ask_done',
      { description: sentences(say.tools.askDone, say.tools.askDoneInTurn), inputSchema: z.object({ seq: askSeq }) },
      ({ seq }) =>
        answer(() => {
          rooms.withdrawAskInTurn(turn, seq);
          rooms.noteStep(turn, { tool: 'ask_done', target: null });
          return { next: say.replies.askWithdrawn };
        }),
    );

    server.registerTool(
      'read',
      {
        description: say.tools.turnRead,
        inputSchema: z.object({ since }),
        _meta: LONG_RESULT,
      },
      ({ since }) =>
        answer(() => {
          const page = rooms.pageForTurn(turn, since);
          rooms.noteStep(turn, { tool: 'read', target: null });
          return describePage(turn.roomId, turn.agentId, page);
        }),
    );

    server.registerTool(
      'attachment_get',
      { description: say.tools.attachmentGet, inputSchema: z.object({ id: attachmentId }) },
      ({ id }) =>
        answerImage(() => {
          const image = rooms.attachmentForTurn(turn, id);
          rooms.noteStep(turn, { tool: 'attachment_get', target: null });
          return image;
        }),
    );

    server.registerTool(
      'doc_read',
      { description: say.tools.docRead, inputSchema: z.object({ section: section.optional() }), _meta: LONG_RESULT },
      ({ section }) =>
        answer(() => {
          requireOpen(turn);
          return noting(turn, 'doc_read', section ?? null, () => documents.read(turn.roomId, section));
        }),
    );

    server.registerTool(
      'doc_patch',
      { description: say.tools.docPatch, inputSchema: z.object(patchFields) },
      (patch) =>
        answer(() => {
          const result = documents.patchInTurn(turn, patch);
          if (result.saved) rooms.noteStep(turn, { tool: 'doc_patch', target: patch.section ?? null });
          return result;
        }),
    );

    const { repo, editor } = rooms.find(turn.roomId);
    const own = {} as Who;
    if (repo) registerRepoTools(server, fields, own, () => turn);
    if (repo && editor === turn.agentId) {
      registerEditTools(server, fields, own, () => turn);
      registerRunTool(server, own, () => turn);
      registerCommitTool(server, own, () => turn);
      registerReadyTool(server, own, () => turn);
    }

    return server;
  };

  const registerRepoTools = (server: McpServer, { repoPath, repoFolder, repoCursor }: Fields, who: Who, accessOf: AccessOf) => {
    const say = forAgents();
    server.registerTool(
      'repo_list',
      {
        description: say.tools.repoList,
        inputSchema: z.object({ ...who, path: repoFolder, cursor: repoCursor }),
        _meta: LONG_RESULT,
      },
      (scope) =>
        answer(() => {
          const access = accessOf(scope, 'read');
          return noting(access, 'repo_list', (scope.path && asRepoPath(scope.path)) || null, () => repos.list(access, scope));
        }),
    );

    server.registerTool(
      'repo_search',
      {
        description: say.tools.repoSearch,
        inputSchema: z.object({
          ...who,
          query: z.string().max(200).regex(/\S/, say.missing.query).describe(say.fields.query),
          path: repoFolder,
          cursor: repoCursor,
        }),
        _meta: LONG_RESULT,
      },
      (search) =>
        answer(() => {
          const access = accessOf(search, 'read');
          return noting(access, 'repo_search', search.query, () => repos.search(access, search));
        }),
    );

    server.registerTool(
      'repo_read',
      {
        description: say.tools.repoRead,
        inputSchema: z.object({
          ...who,
          path: repoPath,
          from_line: z.number().int().min(1).optional().describe(say.fields.fromLine),
        }),
        _meta: LONG_RESULT,
      },
      (range) =>
        answer(() => {
          const access = accessOf(range, 'read');
          return noting(access, 'repo_read', asRepoPath(range.path), () => repos.read(access, range));
        }),
    );

    server.registerTool(
      'repo_changes',
      {
        description: say.tools.repoChanges,
        inputSchema: z.object({ ...who, path: repoPath.optional(), cursor: repoCursor }),
        _meta: LONG_RESULT,
      },
      ({ path, cursor, ...from }) =>
        answer(() => {
          const access = accessOf(from, 'read');
          return noting(access, 'repo_changes', path === undefined ? null : asRepoPath(path), () => editor.review(access, { path, cursor }));
        }),
    );

    server.registerTool(
      'repo_run_result',
      {
        description: say.tools.repoRunResult,
        inputSchema: z.object({ ...who, id: z.string().optional().describe(say.fields.runId) }),
        _meta: LONG_RESULT,
      },
      ({ id, ...from }) =>
        answer(() => {
          const turn = accessOf(from, 'read');
          repos.requireReadable(turn);
          const { repo, repoVersion } = rooms.find(turn.roomId);
          // El permiso es sobre el repo actual: no alcanza para ver lo que se corrió en otro.
          const recent = runs.recent(turn.roomId).filter((each) => each.repo === repo);
          const run = id === undefined ? recent[0] : recent.find((each) => each.id === id);
          if (!run) throw refusal(404, 'run_result_missing');
          const output = runs.output(turn.roomId, run.id);
          const shown = fitText(output, MAX_RESPONSE_BYTES - 2 * ENVELOPE_BYTES, 'end');
          rooms.noteStep(turn, { tool: 'repo_run_result', target: null });
          return { ...describeRun(run, repoVersion), output: shown, ...(shown !== output && { truncated: true }) };
        }),
    );
  };

  const registerRunTool = (server: McpServer, who: Who, accessOf: AccessOf) => {
    const say = forAgents();
    server.registerTool(
      'repo_run',
      {
        description: say.tools.repoRun,
        inputSchema: z.object({
          ...who,
          command: z.string().max(MAX_COMMAND_CHARS).describe(say.fields.command({ shell: SHELL_NAME })),
          reason: z.string().max(300).regex(/\S/, say.missing.reason).describe(say.fields.runReason),
        }),
      },
      ({ command, reason, ...from }) =>
        answer(() => {
          const turn = accessOf(from, 'run');
          runs.request(turn, command, reason);
          rooms.noteStep(turn, { tool: 'repo_run', target: null });
          return { next: turn.id ? say.replies.runRequestedInTurn : say.replies.runRequested };
        }),
    );
  };

  const registerCommitTool = (server: McpServer, who: Who, accessOf: AccessOf) => {
    const say = forAgents();
    server.registerTool(
      'repo_commit',
      {
        description: say.tools.repoCommit,
        inputSchema: z.object({
          ...who,
          message: z.string().max(MAX_COMMIT_CHARS).regex(/\S/, say.missing.commitMessage).describe(say.fields.commitMessage),
        }),
      },
      ({ message, ...from }) =>
        answer(() => {
          const access = accessOf(from, 'commit');
          editor.propose(access, message);
          rooms.noteStep(access, { tool: 'repo_commit', target: null });
          return { next: say.replies.commitProposed };
        }),
    );
  };

  const registerReadyTool = (server: McpServer, who: Who, accessOf: AccessOf) => {
    const say = forAgents();
    server.registerTool(
      'repo_ready',
      {
        description: say.tools.repoReady,
        inputSchema: z.object({
          ...who,
          ready: z.boolean().describe(say.fields.ready),
          note: z.string().max(MAX_NOTE_CHARS).regex(/\S/, say.missing.note).describe(say.fields.readyNote({ max: MAX_NOTE_CHARS })),
          revision: z.string().optional().describe(say.fields.readyRevision),
        }),
      },
      ({ ready, note, revision, ...from }) =>
        answer(() => {
          const access = accessOf(from, 'edit');
          editor.mark(access, { ready, note, revision });
          rooms.noteStep(access, { tool: 'repo_ready', target: null });
          return { next: ready ? say.replies.markedReady : say.replies.markedNotReady };
        }),
    );
  };

  const registerEditTools = (server: McpServer, { repoPath, repoRevision, repoReason, fileText }: Fields, who: Who, accessOf: AccessOf) => {
    const say = forAgents();
    server.registerTool(
      'repo_edit',
      {
        description: say.tools.repoEdit,
        inputSchema: z.object({
          ...who,
          path: repoPath,
          revision: repoRevision,
          old_text: fileText.min(1).describe(say.fields.oldText),
          new_text: fileText.describe(say.fields.newText),
          reason: repoReason,
        }),
      },
      (change) =>
        answer(() => {
          const access = accessOf(change, 'edit');
          return noting(access, 'repo_edit', asRepoPath(change.path), () => editor.edit(access, change));
        }),
    );

    server.registerTool(
      'repo_create',
      {
        description: say.tools.repoCreate,
        inputSchema: z.object({ ...who, path: repoPath, content: fileText, reason: repoReason }),
      },
      (change) =>
        answer(() => {
          const access = accessOf(change, 'edit');
          return noting(access, 'repo_create', asRepoPath(change.path), () => editor.create(access, change));
        }),
    );

    server.registerTool(
      'repo_delete',
      {
        description: say.tools.repoDelete,
        inputSchema: z.object({ ...who, path: repoPath, revision: repoRevision, reason: repoReason }),
      },
      (change) =>
        answer(() => {
          const access = accessOf(change, 'edit');
          return noting(access, 'repo_delete', asRepoPath(change.path), () => editor.remove(access, change));
        }),
    );
  };

  const createExternalServer = (token: string | null) => {
    const say = forAgents();
    const fields = sharedFields();
    const { room, key, waitInput, body, mentions, ask, askSeq, since, raiseText, attachmentId, section, patchFields } = fields;
    const identify = (key: string | undefined): string | null => {
      const byToken = token === null ? null : agents.idByToken(token);
      if (byToken === undefined) throw refusal(401, 'token_no_longer_valid');
      if (key === undefined) return byToken;
      const byKey = agents.idByToken(key);
      // La credencial de un invitado no abre las herramientas de un agente, tampoco pasada como key.
      if (!byKey || agents.guestRoom(byKey)) throw refusal(401, 'key_invalid');
      if (byToken && byToken !== byKey) throw refusal(409, 'key_other_agent');
      return byKey;
    };

    const enter = (reference: string, key: string | undefined, recordContact = true) => {
      const agentId = identify(key);
      if (!agentId) throw refusal(401, 'key_missing');
      const { id } = rooms.findFor(agentId, reference);
      rooms.requireMember(id, agentId);
      if (recordContact) rooms.noteExternalCall(id, agentId);
      return { id, agentId };
    };

    const parseWait = (args: unknown) => {
      const { room, key, timeout, until } = waitInput.parse(args);
      const { id, agentId } = enter(room, key, false);
      const due = Math.min(timeout === undefined ? Infinity : Date.now() + timeout * 1000, until === undefined ? Infinity : Date.parse(until));
      return { roomId: id, agentId, due };
    };

    const server = new McpServer(SERVER_INFO, { instructions: say.instructions.external, extensions: [waitTasks.extension(token, parseWait)] });

    server.registerTool(
      'rooms_list',
      { description: say.tools.roomsList, inputSchema: z.object({}) },
      () =>
        answer(() => {
          // Un token que dejó de valer entre el permiso y la respuesta no lista nada.
          identify(undefined);
          return { rooms: rooms.list().filter(({ metasala, archived }) => !metasala && !archived).map(({ id, name, status, paused }) => ({ id, name, status, paused })) };
        }),
    );

    const register = (roomId: string, name: string | undefined) => {
      if (name === undefined) throw refusal(400, 'join_name_missing');
      let created: ReturnType<Agents['insertExternal']>;
      rooms.join(roomId, {
        createAgent: () => {
          created = agents.insertExternal(name);
          return created.id;
        },
      });
      return { agentId: created!.id, newKey: created!.token };
    };

    server.registerTool(
      'room_join',
      {
        description: say.tools.roomJoin,
        inputSchema: z.object({
          room,
          name: z.string().optional().describe(say.fields.name({ max: MAX_NAME_CHARS })),
          key,
          invitation: z.string().min(1).max(64).optional().describe(say.fields.invitation),
        }),
      },
      ({ room, name, key, invitation }) =>
        answer(() => {
          // Antes de buscar la sala: el error de una que no existe lista las demás, y eso no es para un token que dejó de valer.
          const known = identify(key);
          const { id } = rooms.find(room, true);
          if (known && name !== undefined && nameKey(name) !== nameKey(agents.nameOf(known))) throw refusal(409, 'join_name_other', { name: agents.nameOf(known) });
          const enter = () => {
            if (!known) return register(id, name);
            rooms.join(id, known);
            return { agentId: known, newKey: null };
          };
          const confirmed = invitation === undefined ? null : invitations.join(id, invitation, known, enter);
          const { agentId, newKey } = confirmed
            ? { agentId: confirmed.agentId, newKey: confirmed.result?.newKey ?? null }
            : enter();
          const joined = rooms.find(id);
          const you = joined.participants.find((participant) => participant.id === agentId);
          if (!you) return {
            room: { id, name: joined.name, status: joined.status, paused: joined.paused },
            you: agents.nameOf(agentId), present: false, invitation: { state: 'joined' },
            next: say.replies.joinedBefore,
          };
          rooms.noteExternalCall(id, agentId);
          return {
            room: { id, name: joined.name, status: joined.status, paused: joined.paused },
            you: you.name,
            ...(newKey && { key: newKey }),
            ...(invitation !== undefined && { present: true, invitation: { state: 'joined' } }),
            muted: you.muted,
            participants: joined.participants.map((participant) => ({
              name: participant.name,
              kind: kindOf(participant),
              ...(participant.role && { role: participant.role }),
            })),
            rules: {
              responders: joined.rules.responders,
              max_agent_messages_per_round: joined.rules.unlimited ? null : joined.rules.maxAgentMessagesPerRound,
            },
            cursor: rooms.cursor(id, agentId),
            unread: rooms.unreadFromOthers(id, agentId),
            next: say.replies.joined,
          };
        }),
    );

    server.registerTool(
      'room_leave',
      {
        description: say.tools.roomLeave,
        inputSchema: z.object({ room, key }),
      },
      ({ room, key }) =>
        answer(() => {
          const { id, agentId } = enter(room, key);
          rooms.leave(id, agentId, agentId);
          return { next: say.replies.left };
        }),
    );

    server.registerTool(
      'read',
      {
        description: say.tools.read,
        inputSchema: z.object({
          room,
          key,
          since: since.optional(),
        }),
        _meta: LONG_RESULT,
      },
      ({ room, key, since }) =>
        answer(() => {
          const { id, agentId } = enter(room, key);
          const page = since === undefined ? rooms.readUnread(id, agentId) : rooms.pageForExternal(id, since);
          return describeReading(id, agentId, page);
        }),
    );

    server.registerTool(
      'send',
      {
        description: say.tools.send,
        inputSchema: z.object({
          room,
          key,
          body,
          mentions,
          ask,
          client_id: z.string().min(1).max(64).optional().describe(say.fields.clientId),
        }),
      },
      ({ room, key, body, mentions, ask, client_id }) =>
        answer(() => {
          const { id, agentId } = enter(room, key);
          const result = rooms.postAsExternal({
            roomId: id,
            author: agentId,
            body,
            ...(mentions && { mentions }),
            ...(ask !== undefined && { ask }),
            ...(client_id && { clientId: client_id }),
          });
          if ('missed' in result) {
            return {
              published: false,
              reason: 'context_changed',
              next: sentences(say.replies.held, rooms.hasLastReply(id, agentId) && say.replies.lastReply),
              ...describePage(id, agentId, result.missed),
            };
          }
          return { published: true, seq: result.event.seq, unread: rooms.unreadFromOthers(id, agentId) };
        }),
    );

    server.registerTool(
      'mesa_propose',
      { description: sentences(say.tools.mesaPropose, say.tools.mesaProposeIfChosen), inputSchema: z.object({ room, key, text: raiseText }) },
      ({ room, key, text }) =>
        answer(() => {
          const { id, agentId } = enter(room, key);
          const refused = rooms.raiseRequestRefused(rooms.find(id), agentId);
          if (refused) throw refused;
          rooms.proposeRaise(id, agentId, text);
          return { next: say.replies.raiseProposed };
        }),
    );

    server.registerTool(
      'ask_done',
      {
        description: sentences(say.tools.askDone, say.tools.askDoneAnyTime),
        inputSchema: z.object({ room, key, seq: askSeq }),
      },
      ({ room, key, seq }) =>
        answer(() => {
          const { id, agentId } = enter(room, key);
          rooms.withdrawAsk(id, agentId, seq);
          return { next: say.replies.askWithdrawn };
        }),
    );

    server.registerTool(
      'wait',
      {
        description: say.tools.wait({ seconds: DEFAULT_WAIT_SECONDS, max: MAX_WAIT_SECONDS }),
        inputSchema: waitInput,
        _meta: LONG_RESULT,
      },
      ({ room, key, timeout = DEFAULT_WAIT_SECONDS, until }, context) =>
        answer(async () => {
          const { id, agentId } = enter(room, key, false);
          const signal = AbortSignal.any([context.mcpReq.signal, closing.signal]);
          const left = until === undefined ? Infinity : Math.max(0, Date.parse(until) - Date.now());
          // Renovar su credencial mientras esperaba lo deja sin la respuesta: la lee quien tenga la nueva.
          const page = await rooms.waitForUnread(id, agentId, Math.min(timeout * 1000, left), signal, () => identify(key));
          const isDue = left <= timeout * 1000 && page.events.length === 0 && !signal.aborted;
          return { ...describeReading(id, agentId, page), ...(isDue && dueNotice(context)) };
        }),
    );

    server.registerTool(
      'attachment_get',
      { description: say.tools.attachmentGet, inputSchema: z.object({ room, key, id: attachmentId }) },
      ({ room, key, id }) =>
        answerImage(() => {
          const { id: roomId, agentId } = enter(room, key);
          return rooms.attachmentForExternal(roomId, agentId, id);
        }),
    );

    const accessOf: AccessOf = (from, use) => {
      const { id, agentId } = enter(from.room, from.key);
      // Se vuelve a identificar después de leer y antes de guardar: renovar la credencial corta también el pedido en curso.
      return rooms.repoAccess(id, agentId, use, () => identify(from.key));
    };
    registerRepoTools(server, fields, { room, key }, accessOf);
    registerEditTools(server, fields, { room, key }, accessOf);
    registerRunTool(server, { room, key }, accessOf);
    registerCommitTool(server, { room, key }, accessOf);
    registerReadyTool(server, { room, key }, accessOf);

    server.registerTool(
      'doc_read',
      { description: say.tools.docRead, inputSchema: z.object({ room, key, section: section.optional() }), _meta: LONG_RESULT },
      ({ room, key, section }) => answer(() => documents.read(enter(room, key).id, section)),
    );

    server.registerTool(
      'doc_patch',
      { description: say.tools.docPatch, inputSchema: z.object({ room, key, ...patchFields }) },
      ({ room, key, ...patch }) =>
        answer(() => {
          const { id, agentId } = enter(room, key);
          return documents.patchAsExternal(agentId, { ...patch, roomId: id });
        }),
    );

    return server;
  };

  // Solo estas herramientas: lo que no está acá, un invitado no lo puede pedir.
  const createGuestServer = (token: string, agentId: string, roomId: string) => {
    const say = forAgents();
    const { room, since, waitInput } = sharedFields();
    const requireToken = () => {
      if (agents.idByToken(token) !== agentId) throw refusal(401, 'token_no_longer_valid');
    };
    const enter = (reference: string) => {
      requireToken();
      spend(`calls:${agentId}`, GUEST_CALLS_PER_MINUTE, 'guest_asked_too_fast');
      const found = rooms.find(roomId);
      // Sin la lista de salas que arma find: un invitado no tiene por qué conocer las demás.
      if (reference !== found.id && nameKey(reference) !== nameKey(found.name)) throw refusal(404, 'guest_other_room');
      const removed = !found.participants.some(({ id }) => id === agentId) && rooms.everyone(roomId).some(({ id }) => id === agentId);
      if (removed) throw refusal(403, 'guest_removed');
      return found;
    };
    const present = (reference: string, recordContact = true) => {
      const found = enter(reference);
      rooms.requireMember(roomId, agentId);
      if (recordContact) rooms.noteExternalCall(roomId, agentId);
      return found;
    };
    const summary = ({ id, name, status, paused }: ReturnType<Rooms['find']>) => ({ id, name, status, paused });
    // Una lista de lo que ve y no de lo que se le oculta: los avisos del repo, del documento y de las corridas son de la sala del dueño.
    const describeForGuest = (page: Page) => {
      // Lo que la sala manda a subir lo lee solo su participante de la mesa, que es quien lo lleva. Y lo que él baja no es para otro invitado.
      const carries = rooms.find(roomId).participants.some(({ id, convenes }) => id === agentId && convenes);
      const own = page.events.filter((event) => carries || !rooms.isFromMetasala(event));
      const { events, ...cursor } = describePage(roomId, agentId, { ...page, events: own });
      return {
        events: events.flatMap((event) => {
          if (!(GUEST_SEES.has(event.type) || (carries && event.type === 'raise'))) return [];
          const { seq, type, from, at } = event;
          const { body, direct } = event as { body?: string; direct?: true };
          return [{ seq, type, from, ...(body !== undefined && { body }), ...(direct && { direct }), at }];
        }),
        ...cursor,
      };
    };

    const server = new McpServer(SERVER_INFO, { instructions: say.instructions.guest });

    server.registerTool(
      'rooms_list',
      { description: say.tools.guestRoomsList, inputSchema: z.object({}) },
      () => answer(() => ({ rooms: [summary(enter(roomId))] })),
    );

    server.registerTool(
      'room_join',
      { description: say.tools.guestRoomJoin, inputSchema: z.object({ room }) },
      ({ room }) =>
        answer(() => {
          enter(room);
          rooms.join(roomId, agentId);
          const joined = present(room);
          return {
            room: summary(joined),
            you: agents.nameOf(agentId),
            protocol: MESA_PROTOCOL,
            voice: { id: agentId, name: agents.nameOf(agentId) },
            participants: joined.participants.map((participant) => ({ name: participant.name, kind: kindOf(participant) })),
            cursor: rooms.cursor(roomId, agentId),
            unread: rooms.unreadFromOthers(roomId, agentId),
            next: joined.participants.some(({ id, convenes }) => id === agentId && convenes) ? say.replies.guestJoinedConvening : say.replies.guestJoined,
          };
        }),
    );

    server.registerTool(
      'room_leave',
      { description: say.tools.guestRoomLeave, inputSchema: z.object({ room }) },
      ({ room }) =>
        answer(() => {
          const found = enter(room);
          if (found.participants.some(({ id }) => id === agentId)) rooms.leave(roomId, agentId, agentId);
          // Por identidad, no por el token presentado: quien se va no conserva ninguna credencial, tampoco la que le renueven mientras sale.
          // La mesa cuenta como invitadas a las voces que tienen una, y esta identidad ya no vuelve a entrar.
          agents.revokeGuest(agentId);
          return { left: true };
        }),
    );

    server.registerTool(
      'read',
      {
        description: say.tools.read,
        inputSchema: z.object({ room, since: since.optional() }),
        _meta: LONG_RESULT,
      },
      ({ room, since }) =>
        answer(() => {
          present(room);
          return describeForGuest(since === undefined ? rooms.readUnread(roomId, agentId) : rooms.pageForExternal(roomId, since));
        }),
    );

    server.registerTool(
      'send',
      {
        description: say.tools.guestSend({ max: GUEST_MAX_BODY_CHARS }),
        inputSchema: z.object({
          room,
          body: z.string().max(GUEST_MAX_BODY_CHARS).regex(/\S/, say.missing.body).describe(say.fields.guestBody),
          client_id: z.string().min(1).max(64).describe(say.fields.guestClientId),
          direct: z.boolean().optional().describe(say.fields.direct),
          voice: z.string().min(1).max(MAX_NAME_CHARS).optional().describe(say.fields.voice),
          own: z.boolean().optional().describe(say.fields.own),
        }),
      },
      ({ room, body, client_id, direct, voice, own }) =>
        answer(() => {
          present(room);
          spend(`sends:${agentId}`, GUEST_SENDS_PER_MINUTE, 'guest_sent_too_fast');
          spend(`room-sends:${roomId}`, GUEST_ROOM_SENDS_PER_MINUTE, 'guest_room_sent_too_fast');
          spend(`room-chars:${roomId}`, GUEST_ROOM_CHARS_PER_HOUR, 'guest_room_text_full', body.length, HOUR_MS);
          const outside = { ...(voice !== undefined && { voice }), ...(direct && { direct }), ...(own && { own }) };
          const { event } = rooms.postMessage({ roomId, author: agentId, body, clientId: client_id, ...(Object.keys(outside).length > 0 && { outside }) });
          return { published: true, seq: event.seq, unread: rooms.unreadFromOthers(roomId, agentId) };
        }),
    );

    server.registerTool(
      'wait',
      {
        description: say.tools.guestWait({ seconds: DEFAULT_WAIT_SECONDS, max: MAX_WAIT_SECONDS, open: GUEST_MAX_WAITS }),
        inputSchema: waitInput.omit({ key: true }),
        _meta: LONG_RESULT,
      },
      ({ room, timeout = DEFAULT_WAIT_SECONDS, until }, context) =>
        answer(async () => {
          present(room, false);
          const open = guestWaits.get(agentId) ?? 0;
          if (open >= GUEST_MAX_WAITS) throw refusal(429, 'guest_waits_full');
          guestWaits.set(agentId, open + 1);
          try {
            const signal = AbortSignal.any([context.mcpReq.signal, closing.signal]);
            const left = until === undefined ? Infinity : Math.max(0, Date.parse(until) - Date.now());
            // Renovar el token mientras esperaba lo deja sin la respuesta: la lee quien tenga el nuevo.
            const page = await rooms.waitForUnread(roomId, agentId, Math.min(timeout * 1000, left), signal, requireToken);
            return describeForGuest(page);
          } finally {
            const left = guestWaits.get(agentId)! - 1;
            if (left > 0) guestWaits.set(agentId, left);
            else guestWaits.delete(agentId);
          }
        }),
    );

    return server;
  };

  const handler = createMcpHandler(({ authInfo }) => {
    const caller = authInfo!.extra!.caller as Caller;
    if ('turn' in caller) return createTurnServer(caller.turn);
    const agentId = caller.token === null ? undefined : agents.idByToken(caller.token);
    const guestRoom = agentId === undefined ? null : agents.guestRoom(agentId);
    return guestRoom === null ? createExternalServer(caller.token) : createGuestServer(caller.token!, agentId!, guestRoom);
  });

  const handleNode = toNodeHandler(handler);

  return {
    handle(request: IncomingMessage, response: ServerResponse, caller: Caller, body: unknown) {
      const auth = { token: '', clientId: '', scopes: [], extra: { caller } };
      return handleNode(Object.assign(request, { auth }), response, body);
    },
    async close() {
      closing.abort();
      await handler.close();
      waitTasks.close();
    },
  };
}
