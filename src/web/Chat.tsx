import { useRef } from 'react';
import type { Room, RoomEvent } from '../shared/types.ts';
import { pauseRoom, resumeRoom, stopRoom } from './api.ts';
import { Composer } from './Composer.tsx';
import { StatusBar } from './StatusBar.tsx';
import { useAction } from './useAction.ts';

const timeFormat = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });

interface ChatProps {
  room: Room;
  events: RoomEvent[] | undefined;
  panelOpen: boolean;
  onTogglePanel: () => void;
}

export function Chat({ room, events, panelOpen, onTogglePanel }: ChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { busy, problem, run } = useAction();
  const { responders, maxAgentMessagesPerRound } = room.rules;

  return (
    <>
      <header className="chat-header">
        <div>
          <h1>{room.name}</h1>
          <p className="muted">
            Ronda {room.roundMessages} de {maxAgentMessagesPerRound} ·{' '}
            {responders === 'all' ? 'responden todos si no mencionás a nadie' : 'responde solo el mencionado'}
          </p>
          {problem && <p className="error" role="alert">{problem}</p>}
        </div>
        <div className="row">
          <button
            className="secondary panel-toggle"
            aria-expanded={panelOpen}
            aria-controls="room-panel"
            onClick={onTogglePanel}
          >
            Panel
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => run(() => (room.paused ? resumeRoom : pauseRoom)(room.id))}
          >
            {room.paused ? 'Reanudar' : 'Pausar'}
          </button>
          <button
            className="secondary danger"
            disabled={busy || room.status === 'stopped'}
            onClick={() => run(() => stopRoom(room.id))}
          >
            Detener
          </button>
        </div>
      </header>
      <div className="messages" ref={scrollRef} role="log" aria-label="Mensajes" tabIndex={0}>
        <div className="message-list">
          {events?.map((event) => <EventItem key={event.seq} event={event} />)}
        </div>
      </div>
      <StatusBar room={room} />
      <Composer roomId={room.id} onSend={() => scrollRef.current?.scrollTo({ top: 0 })} />
    </>
  );
}

function describeNotice({ type, authorName, body, document }: RoomEvent): string | null {
  if (type === 'join') return `${authorName} entró a la sala`;
  if (!document) return body;
  const place = document.section === null ? 'el documento' : `la sección ${document.section}`;
  return `${authorName} editó ${place} · versión ${document.version}. ${body}`;
}

function EventItem({ event }: { event: RoomEvent }) {
  const sentAt = new Date(event.createdAt);
  const color = event.authorColor ?? undefined;
  if (event.type !== 'message') {
    const text = describeNotice(event);
    if (!text) return null;
    return event.type === 'error'
      ? <p className="turn-error">{text}</p>
      : <div className="notice"><span>{text}</span></div>;
  }
  return (
    <article className="message">
      <div className="avatar" style={{ background: color }} aria-hidden="true">{event.authorName[0]}</div>
      <div className="message-content">
        <div className="message-author">
          <span style={{ color }}>{event.authorName}</span>
          {event.author === 'human' && <span className="muted">vos</span>}
          <time className="muted" dateTime={event.createdAt} title={dateTimeFormat.format(sentAt)}>
            {timeFormat.format(sentAt)}
          </time>
        </div>
        <div className="message-body">{event.body}</div>
      </div>
    </article>
  );
}
