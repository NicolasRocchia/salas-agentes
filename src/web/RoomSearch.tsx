import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { RoomEvent } from '../shared/types.ts';
import type { Mentionable } from './mentions.ts';
import { describeResults, foldQuery, nearest, step } from './search.ts';
import { rangesOf, readMessage, type MessageText } from './searchText.ts';

export interface Found {
  seq: number;
}

interface RoomSearchProps {
  scrollRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  events: RoomEvent[] | undefined;
  people: Mentionable;
  found: Found | null;
  onFound: (found: Found | null) => void;
  onClose: () => void;
}

function bringIntoView(scroller: Element, target: StaticRange): void {
  const range = document.createRange();
  range.setStart(target.startContainer, target.startOffset);
  range.setEnd(target.endContainer, target.endOffset);
  const sideways = target.startContainer.parentElement?.closest('pre, .table-scroll');
  if (sideways) {
    const frame = sideways.getBoundingClientRect();
    const place = range.getBoundingClientRect();
    if (place.left < frame.left || place.right > frame.right) sideways.scrollLeft += place.left - frame.left - frame.width / 3;
  }
  const frame = scroller.getBoundingClientRect();
  const wanted = scroller.scrollTop + range.getBoundingClientRect().top - frame.top - frame.height / 3;
  // En 0 el navegador se queda en el final: cada mensaje nuevo correría el resultado que se está mirando.
  scroller.scrollTop = Math.min(-1, wanted);
}

export function RoomSearch({ scrollRef, inputRef, events, people, found, onFound, onClose }: RoomSearchProps) {
  const [typed, setTyped] = useState('');
  const [results, setResults] = useState<number[]>([]);
  const query = foldQuery(typed);
  const textsRef = useRef(new Map<number, { event: RoomEvent; text: MessageText }>());
  const foundRef = useRef(found);
  foundRef.current = found;
  const searchedRef = useRef('');

  useEffect(() => inputRef.current?.focus(), [inputRef]);

  useLayoutEffect(() => {
    const texts = textsRef.current;
    return () => texts.clear();
  }, [people]);

  useLayoutEffect(() => {
    const texts = textsRef.current;
    const next: number[] = [];
    if (query && events && scrollRef.current) {
      const messages = scrollRef.current.querySelectorAll('[data-seq]');
      events.filter(({ type }) => type === 'message').forEach((event, index) => {
        let known = texts.get(event.seq);
        if (known?.event !== event) texts.set(event.seq, (known = { event, text: readMessage(messages[index]!) }));
        if (known.text.text.includes(query)) next.push(event.seq);
      });
    }
    setResults(next);
    const current = foundRef.current?.seq ?? null;
    if (searchedRef.current !== query) {
      searchedRef.current = query;
      const seq = nearest(next, current);
      onFound(seq === null ? null : { seq });
    } else if (current !== null && !next.includes(current)) onFound(null);
  }, [events, people, query, scrollRef, onFound]);

  useLayoutEffect(() => {
    if (!('highlights' in CSS)) return;
    const others: StaticRange[] = [];
    const own: StaticRange[] = [];
    for (const seq of results) {
      const text = textsRef.current.get(seq)?.text;
      if (text) (seq === found?.seq ? own : others).push(...rangesOf(text, query));
    }
    CSS.highlights.set('search', new Highlight(...others));
    CSS.highlights.set('search-found', new Highlight(...own));
    return () => {
      CSS.highlights.delete('search');
      CSS.highlights.delete('search-found');
    };
  }, [results, found, query, people]);

  useLayoutEffect(() => {
    const text = found && textsRef.current.get(found.seq)?.text;
    const [first] = text ? rangesOf(text, query) : [];
    if (first && scrollRef.current) bringIntoView(scrollRef.current, first);
  }, [found, scrollRef]);

  const go = (towards: 'older' | 'newer') => {
    const seq = step(results, found?.seq ?? null, towards);
    if (seq !== null) onFound({ seq });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'Enter' && event.target === inputRef.current) {
      event.preventDefault();
      go(event.shiftKey ? 'newer' : 'older');
    }
  };

  const none = results.length === 0;
  return (
    <form className="room-search" role="search" onKeyDown={onKeyDown} onSubmit={(event) => event.preventDefault()}>
      <input
        ref={inputRef}
        aria-label="Buscar en los mensajes de esta sala"
        placeholder="Buscar en los mensajes de esta sala"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      <span className="muted search-count" role="status">{query && events ? describeResults(results, found?.seq ?? null) : ''}</span>
      <button type="button" className="small" aria-label="Resultado anterior" title="Anterior (Enter)" disabled={none} onClick={() => go('older')}>↑</button>
      <button type="button" className="small" aria-label="Resultado siguiente" title="Siguiente (Mayús+Enter)" disabled={none} onClick={() => go('newer')}>↓</button>
      <button type="button" className="small" aria-label="Cerrar la búsqueda" title="Cerrar (Esc)" onClick={onClose}>✕</button>
    </form>
  );
}
