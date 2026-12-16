export type RoomStatus = 'idle' | 'running' | 'paused' | 'stopped';

export type EventType =
  | 'message'
  | 'join'
  | 'leave'
  | 'turn_start'
  | 'turn_end'
  | 'pause'
  | 'resume'
  | 'doc_patch'
  | 'error';

export interface Participant {
  id: string;
  name: string;
  adapter: string;
  model: string | null;
}

export interface ActiveTurn {
  agentId: string;
  startedAt: string;
}

export interface Room {
  id: string;
  name: string;
  status: RoomStatus;
  participants: Participant[];
  turn: ActiveTurn | null;
  createdAt: string;
}

export interface RoomEvent {
  seq: number;
  roomId: string;
  type: EventType;
  author: string;
  authorName: string;
  authorColor: string | null;
  body: string | null;
  mentions: string[];
  createdAt: string;
}

export type ClientMessage = { type: 'subscribe'; roomId: string; since: number };

export type ServerMessage =
  | { type: 'room'; room: Room }
  | { type: 'events'; roomId: string; events: RoomEvent[] }
  | { type: 'error'; message: string };
