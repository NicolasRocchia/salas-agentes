import { useState, type KeyboardEvent, type RefObject } from 'react';
import { findPaths } from './review.ts';
import { useTexts } from './useTexts.ts';

export interface FoundFile {
  path: string;
}

interface FileSearchProps {
  inputRef: RefObject<HTMLInputElement | null>;
  // En el orden en que se ven.
  paths: string[];
  found: FoundFile | null;
  onFound: (found: FoundFile | null) => void;
  onLeave: () => void;
}

export function FileSearch({ inputRef, paths, found, onFound, onLeave }: FileSearchProps) {
  const t = useTexts().review.search;
  const [typed, setTyped] = useState('');
  const matches = findPaths(paths, typed);
  const place = found === null ? -1 : matches.indexOf(found.path);

  const search = (text: string) => {
    setTyped(text);
    const next = findPaths(paths, text);
    const path = found !== null && next.includes(found.path) ? found.path : next[0];
    onFound(path === undefined ? null : { path });
  };
  const go = (step: number) => {
    if (matches.length > 0) onFound({ path: matches[place === -1 ? 0 : (place + step + matches.length) % matches.length]! });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') go(event.shiftKey ? -1 : 1);
    else if (event.key === 'Escape') {
      setTyped('');
      onLeave();
    } else return;
    event.preventDefault();
  };

  return (
    <form className="file-search" role="search" onKeyDown={onKeyDown} onSubmit={(event) => event.preventDefault()}>
      <input ref={inputRef} aria-label={t.label} placeholder={t.label} title={t.help} value={typed} onChange={(event) => search(event.target.value)} />
      <span className="muted search-count" role="status">
        {typed.trim() === '' ? '' : matches.length === 0 ? t.none : t.place({ place: place + 1, total: matches.length })}
      </span>
    </form>
  );
}
