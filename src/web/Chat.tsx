import { useRef } from 'react';
import type { Room, RoomEvent } from '../shared/types.ts';
import { AddAgent } from './AddAgent.tsx';
import { Composer } from './Composer.tsx';
import { InviteButton } from './InviteButton.tsx';
import { TurnBar } from './TurnBar.tsx';

const timeFormat = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' });

export function Chat({ room, events }: { room: Room; events: RoomEvent[] | undefined }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <header className="chat-header">
        <h1>{room.name}</h1>
        <div className="row">
          <AddAgent room={room} />
          <InviteButton room={room} />
        </div>
      </header>
      <div className="messages" ref={scrollRef} role="log" aria-label="Mensajes" tabIndex={0}>
        <div className="message-list">
          {events?.map((event) => <EventItem key={event.seq} event={event} />)}
        </div>
      </div>
      {room.turn && <TurnBar key={room.turn.startedAt} room={room} turn={room.turn} />}
      <Composer roomId={room.id} onSend={() => scrollRef.current?.scrollTo({ top: 0 })} />
    </>
  );
}

function EventItem({ event }: { event: RoomEvent }) {
  const sentAt = new Date(event.createdAt);
  const color = event.authorColor ?? undefined;
  if (event.type !== 'message') {
    const text = event.type === 'join' ? `${event.authorName} entró a la sala` : event.body;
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
