import { useEffect, useState } from 'react';
import { useTexts } from './useTexts.ts';

const FEEDBACK_MS = 2000;

interface CopyButtonProps {
  text: string;
  label: string;
  name?: string;
  done?: string;
  title?: string;
  small?: boolean;
  plain?: boolean;
}

export function CopyButton({ text, label, name, done, title, small, plain }: CopyButtonProps) {
  const t = useTexts().copy;
  const [result, setResult] = useState<'done' | 'failed' | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('done');
    } catch {
      setResult('failed');
    }
  };

  return (
    <button className={plain ? 'plain' : small ? 'small' : 'secondary'} onClick={copy} title={title} aria-label={result ? undefined : name}>
      <span aria-live="polite">{result === 'done' ? done ?? t.done : result === 'failed' ? t.failed : label}</span>
    </button>
  );
}
