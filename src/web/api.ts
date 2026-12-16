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
  if (!response.ok) throw new Error(`${url} respondió ${response.status}`);
  return response.json();
}

export const fetchRooms = () => request<Room[]>('/api/rooms');

export const createRoom = (name: string) => request<Room>('/api/rooms', { name });

export const postMessage = (roomId: string, message: { body: string; clientId: string }) =>
  request<RoomEvent>(`/api/rooms/${roomId}/messages`, message);
