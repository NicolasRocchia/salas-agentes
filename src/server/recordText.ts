import { noReplyNote, passNote } from '../shared/passes.ts';
import type { RecordNotice } from '../shared/recordNotice.ts';

export function recordText(notice: RecordNotice): string {
  switch (notice.code) {
    case 'turn_passed':
      return passNote(notice.name);
    case 'turn_unanswered':
      return noReplyNote(notice.name);
    case 'commit_requested':
      return `${notice.name} propuso commitear los cambios con este mensaje:\n\n${notice.message}`;
  }
}
