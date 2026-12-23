import { useEffect, useState } from 'react';
import { useTexts } from './useTexts.ts';

const FEEDBACK_MS = 2000;

interface CopyButtonProps {
  text: string;
  label: string;
  title?: string;
  small?: boolean;
}

export function CopyButton({ text, label, title, small }: CopyButtonProps) {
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
    <button className={small ? 'small' : 'secondary'} onClick={copy} title={title}>
      <span aria-live="polite">{result === 'done' ? t.done : result === 'failed' ? t.failed : label}</span>
    </button>
  );
}
