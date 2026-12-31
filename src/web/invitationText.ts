import { LONG_WAIT_SECONDS } from '../shared/listening.ts';
import { texts } from '../shared/texts/index.ts';
import type { Room } from '../shared/types.ts';
import type { Target } from './connectionText.ts';

export interface InvitationText {
  room: Pick<Room, 'id' | 'name'>;
  target: Target;
  code: string;
  short: boolean;
  longWait?: boolean;
}

export function invitationText({ room, target: { name, url }, code, short, longWait = false }: InvitationText): string {
  const t = texts().invitationText;
  const steps = [t.listen, longWait && t.longWait({ seconds: LONG_WAIT_SECONDS }), t.speak].filter(Boolean).join(' ');
  const join = `${t.enter({ room: room.name, id: room.id, server: name, url })}\n${t.code({ code })}\n${steps}`;
  if (short) return `${join}\n\n${t.noTools}`;
  return `${join}\n\n${t.setup}\n\n${JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2)}\n\n${t.noSetup}`;
}
