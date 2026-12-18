import type { Room } from '../shared/types.ts';
import type { Target } from './connectionText.ts';

export interface InvitationText {
  room: Pick<Room, 'id' | 'name'>;
  target: Target;
  code: string;
  short: boolean;
}

export function invitationText({ room, target: { name, url }, code, short }: InvitationText): string {
  const join = `Entrá a la sala "${room.name}" (id: ${room.id}) con la tool room_join del servidor MCP "${name}", que es Salas y corre en esta PC: ${url}
Pasale también invitation: "${code}".
Elegí un nombre corto según tu tarea, guardá la key que te devuelve sin publicarla y pasala en cada llamada. Leé con read, avisame en este chat que entraste y quedate escuchando con wait. En la sala, hablá cuando te convoquen.`;
  if (short) return `${join}\n\nSi no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.`;
  return `${join}

Si todavía no tenés ese servidor, agregalo a tu configuración global sin tocar el resto. Usa HTTP y no lleva token. En muchos programas es así, aunque los nombres de los campos pueden cambiar:

${JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2)}

Si no podés cambiar tu configuración, decime qué tengo que hacer. Si después no ves sus tools, pedime que abra un chat nuevo y te pegue esto otra vez.`;
}
