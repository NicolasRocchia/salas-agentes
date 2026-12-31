import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { parseSections, sectionKey } from '../shared/sections.ts';
import type { DocumentView } from '../shared/types.ts';
import { Markdown } from './Markdown.tsx';
import { linksOf } from './references.ts';
import { useTexts } from './useTexts.ts';

const START_MARGIN = 24;

interface DocumentReaderProps {
  // La versión que se lee. No cambia sola: si hay otra, espera a que la persona la pida.
  reading: DocumentView;
  latest: DocumentView;
  section: string | null;
  hasDraft: boolean;
  onLatest: () => void;
  onEdit: ((section: string | null) => void) | null;
  onClose: () => void;
}

export function DocumentReader({ reading, latest, section, hasDraft, onLatest, onEdit, onClose }: DocumentReaderProps) {
  const texts = useTexts();
  const t = texts.document;
  const { sections } = useMemo(() => parseSections(reading.content), [reading.content]);
  const links = useMemo(() => linksOf(reading.content), [reading.content]);
  const textRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(() => Math.max(0, sections.findIndex(({ title }) => sectionKey(title) === sectionKey(section))));

  const show = (index: number) => textRef.current?.children[index]?.scrollIntoView({ block: 'start' });
  const sectionAtTop = () => {
    const text = textRef.current!;
    const top = text.getBoundingClientRect().top + START_MARGIN;
    return Math.max(0, [...text.children].findLastIndex((child) => child.getBoundingClientRect().top <= top));
  };
  const takeLatest = () => {
    const text = textRef.current!;
    const here = text.children[at]!;
    const start = here.getBoundingClientRect().top;
    text.focus({ preventScroll: true });
    flushSync(onLatest);
    const next = here.isConnected ? here : text.children[Math.min(at, text.children.length - 1)]!;
    if (next === here) text.scrollTop += here.getBoundingClientRect().top - start;
    // Si la acortaron o la quitaron, lo que queda a la vista ya es otra.
    if (text.children[sectionAtTop()] !== here) next.scrollIntoView({ block: 'start' });
    setAt(sectionAtTop());
  };

  useEffect(() => {
    // Un cuadro después: recién ahí la ventana está abierta y se puede desplazar.
    const frame = requestAnimationFrame(() => {
      show(at);
      textRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <>
      <div className="reader-head">
        <h2 id="document-title">{t.reader.title({ version: reading.version })}</h2>
        {sections.length > 1 && (
          <select title={t.reader.goToSection} value={at} onChange={(event) => show(Number(event.target.value))}>
            {sections.map(({ title }, index) => <option key={title ?? ''} value={index}>{title ?? t.beforeFirstTitle}</option>)}
          </select>
        )}
        {onEdit && (
          <button className="plain" onClick={() => onEdit(sections[at]?.title ?? null)}>
            {hasDraft ? t.resumeDraft : t.edit}
          </button>
        )}
        <button className="plain" onClick={onClose}>{texts.actions.close}</button>
      </div>
      <div ref={textRef} className="reader-text" role="region" aria-label={t.reader.text} tabIndex={0} onScroll={() => setAt(sectionAtTop())}>
        {sections.map(({ title, text }) => (
          <section key={title ?? ''} className="message-body"><Markdown text={text} links={links} /></section>
        ))}
        {sections.length === 0 && <p className="muted">{t.reader.empty}</p>}
      </div>
      <div className="reader-news" role="status">
        {latest.version > reading.version && (
          <>
            <span>{latest.last ? t.reader.newVersionBy({ name: latest.last.authorName }) : t.reader.newVersion}</span>
            <button className="small" onClick={takeLatest}>{t.reader.seeNewVersion}</button>
          </>
        )}
      </div>
    </>
  );
}
