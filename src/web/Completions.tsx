import { useEffect, useRef } from 'react';
import type { Participant } from '../shared/types.ts';
import { useTexts } from './useTexts.ts';

interface CompletionsProps {
  id: string;
  options: Participant[];
  chosen: number;
  onChoose: (index: number) => void;
  onPick: (agent: Participant) => void;
}

export function Completions({ id, options, chosen, onChoose, onPick }: CompletionsProps) {
  const t = useTexts().composer;
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    listRef.current!.children[chosen]!.scrollIntoView({ block: 'nearest' });
  }, [chosen]);

  return (
    // El foco se queda en el campo.
    <ul ref={listRef} id={id} className="completions" role="listbox" aria-label={t.agents} onMouseDown={(event) => event.preventDefault()}>
      {options.map((agent, index) => (
        <li
          key={agent.id}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === chosen}
          onMouseMove={() => onChoose(index)}
          onClick={() => onPick(agent)}
        >
          <span style={{ color: agent.color ?? undefined }}>{agent.name}</span>
          {agent.muted && <span className="muted">{t.muted}</span>}
        </li>
      ))}
    </ul>
  );
}
