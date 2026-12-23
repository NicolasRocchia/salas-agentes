import type { Shape } from '../write.ts';
import type { errors as original } from './es.ts';

export const errors: Shape<typeof original> = {
  internal: 'Internal server error.',
  client_id_reused: 'That client_id was already used with another message.',
  not_own: "That isn't something this room sent to the table and is still waiting to get back.",
  room_not_found: "That room doesn't exist.\nAvailable rooms:{rooms}",
  room_name_shared: 'Several rooms have that name: use the id.\nAvailable rooms:{rooms}',
};
