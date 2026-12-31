import { useState } from 'react';
import type { DocumentView, Room } from '../shared/types.ts';
import { Dialog } from './Dialog.tsx';
import { DocumentEditor } from './DocumentEditor.tsx';
import { DocumentReader } from './DocumentReader.tsx';
import { useHasDraft } from './draft.ts';
import type { LoadDocument } from './useDocument.ts';

export interface DocumentPlace {
  editing: boolean;
  // null es lo que está antes del primer título. Sin sección, el editor se abre donde empiezan los cambios del borrador.
  section?: string | null;
}

interface DocumentWindowProps {
  room: Room;
  view: DocumentView;
  start: DocumentPlace;
  load: LoadDocument;
  onClose: () => void;
}

export function DocumentWindow({ room: { id: roomId, archived }, view, start, load, onClose }: DocumentWindowProps) {
  const [{ editing, section }, setPlace] = useState(start);
  const [reading, setReading] = useState(view);
  const hasDraft = useHasDraft(roomId);

  return (
    <Dialog titleId="document-title" reader onClose={onClose}>
      {editing ? (
        <DocumentEditor
          roomId={roomId}
          from={reading}
          latest={view}
          section={section}
          load={load}
          onRead={(next) => setPlace({ editing: false, section: next })}
          onSaved={(saved, next) => {
            setReading(saved);
            setPlace({ editing: false, section: next });
          }}
          onClose={onClose}
        />
      ) : (
        <DocumentReader
          reading={reading}
          latest={view}
          section={section ?? null}
          hasDraft={hasDraft}
          onLatest={() => setReading(view)}
          onEdit={archived ? null : (next) => setPlace({ editing: true, section: next })}
          onClose={onClose}
        />
      )}
    </Dialog>
  );
}
