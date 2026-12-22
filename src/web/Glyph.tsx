import type { ReactNode } from 'react';
import type { GlyphKind } from './inbox.ts';

const SHAPES: Record<GlyphKind, ReactNode> = {
  turn: <path d="M6 1.2 10.8 6 6 10.8 1.2 6Z" fill="currentColor" />,
  running: <circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="16 11" strokeLinecap="round" />,
  paused: <path d="M3.5 2.5v7M8.5 2.5v7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
  limit: <path d="M2 2.5h8M6 10V5M3.8 7.2 6 5l2.2 2.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />,
  stopped: <rect x="2.5" y="2.5" width="7" height="7" rx="1" fill="currentColor" />,
  unread: <circle cx="6" cy="6" r="2.6" fill="currentColor" />,
};

// Siempre al lado de un texto que dice lo mismo: por eso no se anuncia.
export const Glyph = ({ kind }: { kind: GlyphKind }) => (
  <svg className={`glyph ${kind}`} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    {SHAPES[kind]}
  </svg>
);

// El punto de un agente: lleno si participa, hueco si no, con aro si está en su turno.
export const Dot = ({ state, color }: { state: 'on' | 'away' | 'thinking'; color: string | null }) => (
  <span className={`dot ${state}`} style={color ? { ['--agent' as string]: color } : undefined} aria-hidden="true" />
);
