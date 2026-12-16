import { useRef } from 'react';
import type { Room, RoomEvent } from '../shared/types.ts';
import { Composer } from './Composer.tsx';
import { InviteButton } from './InviteButton.tsx';

const timeFormat = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });

export function Chat({ room, events }: { room: Room; events: RoomEvent[] | undefined }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <header className="chat-header">
        <h1>{room.name}</h1>
        <InviteButton room={room} />
      </header>
      <div className="messages" ref={scrollRef} role="log" aria-label="Mensajes" tabIndex={0}>
        <div className="message-list">
          {events?.map((event) => <EventItem key={event.seq} event={event} />)}
        </div>
      </div>
      <Composer roomId={room.id} onSend={() => scrollRef.current?.scrollTo({ top: 0 })} />
    </>
  );
}

function EventItem({ event }: { event: RoomEvent }) {
  const sentAt = new Date(event.createdAt);
  const color = event.authorColor ?? undefined;
  if (event.type !== 'message') {
    return (
      <div className="notice">
        {event.type === 'join' ? `${event.authorName} entró a la sala` : `${event.authorName}: ${event.type}`}
      </div>
    );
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
