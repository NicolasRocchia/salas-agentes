import type { Shape } from '../write.ts';
import type { errors as original } from './es.ts';

export const errors: Shape<typeof original> = {
  internal: 'Internal server error.',
  origin_not_allowed: 'Origin not allowed.',
  client_id_reused: 'That client_id was already used with another message.',
  not_own: "That isn't something this room sent to the table and is still waiting to get back.",
  room_not_found: "That room doesn't exist.\nAvailable rooms:{rooms}",
  room_name_shared: 'Several rooms have that name: use the id.\nAvailable rooms:{rooms}',
  empty_message: 'Write something or attach an image.',
  window_only: 'That has to be done from the Salas window.',
  image_too_large: 'The image is over 5 MB.',
  image_not_file: 'Send the image as a file.',
  alerts_app_only: 'Windows notifications are set from the Salas app.',
  connections_app_only: 'To connect with a button, use the Salas app.',
  chat_app_only: 'Open Salas in the Windows app to start a chat.',
  picker_app_only: 'Type the path: the folder picker is only in the desktop app.',
  metasala_entry: 'A table is joined with a guest credential.',
  metasala_no_stop: "A table can't be stopped, because only the person could resume it and they don't write there. Pause it instead.",
  metasala_rooms_removal: "A table's rooms are removed from “Table”.",
};
