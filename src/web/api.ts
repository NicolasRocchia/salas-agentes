import type { AdapterId } from '../shared/adapters.ts';
import type { Room, RoomEvent, RoomRules } from '../shared/types.ts';

async function request<T>(url: string, body?: object, method = 'POST'): Promise<T> {
  const response = await fetch(
    url,
    body && {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(problem?.message ?? `El servidor respondió ${response.status}.`);
  }
  return response.json();
}

export const fetchRooms = () => request<Room[]>('/api/rooms');

export const createRoom = (name: string) => request<Room>('/api/rooms', { name });

export const addAgent = (roomId: string, agent: { name: string; adapter: AdapterId; model: string }) =>
  request<Room>(`/api/rooms/${roomId}/agents`, agent);

export const stopRoom = (roomId: string) => request<Room>(`/api/rooms/${roomId}/stop`, {});

export const pauseRoom = (roomId: string) => request<Room>(`/api/rooms/${roomId}/pause`, {});

export const resumeRoom = (roomId: string) => request<Room>(`/api/rooms/${roomId}/resume`, {});

export const cutTurn = (roomId: string, turnId: string) =>
  request<Room>(`/api/rooms/${roomId}/turns/${turnId}/cut`, {});

export const setMuted = (roomId: string, agentId: string, muted: boolean) =>
  request<Room>(`/api/rooms/${roomId}/agents/${agentId}`, { muted }, 'PATCH');

export const setRules = (roomId: string, rules: Partial<RoomRules>) =>
  request<Room>(`/api/rooms/${roomId}/rules`, rules, 'PATCH');

export const postMessage = (roomId: string, message: { body: string; clientId: string }) =>
  request<RoomEvent>(`/api/rooms/${roomId}/messages`, message);
