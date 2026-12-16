import type { AdapterId } from '../shared/adapters.ts';
import type { Room, RoomEvent } from '../shared/types.ts';

async function request<T>(url: string, body?: object): Promise<T> {
  const response = await fetch(
    url,
    body && {
      method: 'POST',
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

export const stopTurn = (roomId: string) => request<Room>(`/api/rooms/${roomId}/stop`, {});

export const postMessage = (roomId: string, message: { body: string; clientId: string }) =>
  request<RoomEvent>(`/api/rooms/${roomId}/messages`, message);
