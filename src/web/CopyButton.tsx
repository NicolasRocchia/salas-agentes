import { useEffect, useState } from 'react';

const FEEDBACK_MS = 2000;

export function CopyButton({ text, label, title }: { text: string; label: string; title?: string }) {
  const [result, setResult] = useState<'Copiado' | 'No se pudo copiar' | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('Copiado');
    } catch {
      setResult('No se pudo copiar');
    }
  };

  return (
    <button className="secondary" onClick={copy} title={title}>
      <span aria-live="polite">{result ?? label}</span>
    </button>
  );
}
