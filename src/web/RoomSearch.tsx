import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { RoomEvent } from '../shared/types.ts';
import type { Mentionable } from './mentions.ts';
import { bySeq, closestFirst, describeResults, foldQuery, nearest, step } from './search.ts';
import { rangesOf, readMessage, type MessageText } from './searchText.ts';
import { useTexts } from './useTexts.ts';

// Una letra suelta puede aparecer un millón de veces, y resaltarlas todas traba la ventana.
const MAX_HIGHLIGHTS = 20_000;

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
  const t = useTexts().roomSearch;
  const [typed, setTyped] = useState('');
  const [results, setResults] = useState<number[]>([]);
  const query = foldQuery(typed);
  const textsRef = useRef(new Map<number, { event: RoomEvent; text: MessageText }>());
  const foundRef = useRef(found);
  foundRef.current = found;
  const searchedRef = useRef('');

  useEffect(() => inputRef.current?.focus(), [inputRef]);

  // También al cambiar el idioma: lo que se lee de un mensaje incluye el rótulo de su pedido, que escribe la app.
  useLayoutEffect(() => {
    const texts = textsRef.current;
    return () => texts.clear();
  }, [people, t]);

  useLayoutEffect(() => {
    const texts = textsRef.current;
    const next: number[] = [];
    if (query && events && scrollRef.current) {
      // Por número y no por posición: en la charla también llevan data-seq los avisos y las propuestas para la mesa.
      const shown = bySeq(scrollRef.current.querySelectorAll<HTMLElement>('[data-seq]'));
      for (const event of events) {
        const message = event.type === 'message' && shown.get(event.seq);
        if (!message) continue;
        let known = texts.get(event.seq);
        if (known?.event !== event) texts.set(event.seq, (known = { event, text: readMessage(message) }));
        if (known.text.text.includes(query)) next.push(event.seq);
      }
    }
    setResults(next);
    const current = foundRef.current?.seq ?? null;
    if (searchedRef.current !== query) {
      searchedRef.current = query;
      const seq = nearest(next, current);
      onFound(seq === null ? null : { seq });
    } else if (current !== null && !next.includes(current)) onFound(null);
  }, [events, people, query, scrollRef, onFound, t]);

  useLayoutEffect(() => {
    if (!('highlights' in CSS)) return;
    const others = new Highlight();
    const own = new Highlight();
    for (const seq of closestFirst(results, found?.seq ?? null)) {
      const left = MAX_HIGHLIGHTS - own.size - others.size;
      if (left <= 0) break;
      const text = textsRef.current.get(seq)?.text;
      if (text) for (const range of rangesOf(text, query, left)) (seq === found?.seq ? own : others).add(range);
    }
    CSS.highlights.set('search', others);
    CSS.highlights.set('search-found', own);
    return () => {
      CSS.highlights.delete('search');
      CSS.highlights.delete('search-found');
    };
  }, [results, found, query, people]);

  useLayoutEffect(() => {
    // Un cuadro después: los mensajes largos de una tanda recién abierta se achican y correrían el resultado.
    const waiting = requestAnimationFrame(() => {
      const text = found && textsRef.current.get(found.seq)?.text;
      const [first] = text ? rangesOf(text, query, 1) : [];
      if (first && scrollRef.current) bringIntoView(scrollRef.current, first);
    });
    return () => cancelAnimationFrame(waiting);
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
        aria-label={t.label}
        placeholder={t.label}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      <span className="muted search-count" role="status">{query && events ? describeResults(results, found?.seq ?? null) : ''}</span>
      <button type="button" className="small" aria-label={t.previous} title={t.previousTitle} disabled={none} onClick={() => go('older')}>↑</button>
      <button type="button" className="small" aria-label={t.next} title={t.nextTitle} disabled={none} onClick={() => go('newer')}>↓</button>
      <button type="button" className="small" aria-label={t.close} title={t.closeTitle} onClick={onClose}>✕</button>
    </form>
  );
}
