import { useState, type FormEvent } from 'react';
import { useAction } from './useAction.ts';
import { useTexts } from './useTexts.ts';

interface NameFormProps {
  id: string;
  label: string;
  initial: string;
  maxLength: number;
  onSave: (name: string) => Promise<unknown>;
  onClose: () => void;
}

export function NameForm({ id, label, initial, maxLength, onSave, onClose }: NameFormProps) {
  const [draft, setDraft] = useState(initial);
  const { busy, problem, run } = useAction();
  const { actions } = useTexts();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    void run(async () => {
      await onSave(draft.trim());
      onClose();
    });
  };

  return (
    <form className="name-form" onSubmit={submit}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        autoFocus
        maxLength={maxLength}
        value={draft}
        onFocus={({ target }) => target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
      />
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" className="primary" disabled={!draft.trim() || busy}>{actions.save}</button>
        <button type="button" className="secondary" onClick={onClose}>{actions.cancel}</button>
      </div>
    </form>
  );
}
