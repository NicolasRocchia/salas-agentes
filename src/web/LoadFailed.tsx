import { tell, wentUnanswered } from './api.ts';
import { useTexts } from './useTexts.ts';

export interface Failed {
  error: unknown;
}

interface LoadFailedProps {
  text: string;
  failed: Failed;
  onRetry: () => void;
}

export function LoadFailed({ text, failed, onRetry }: LoadFailedProps) {
  const texts = useTexts();
  const { noAnswer, retry } = texts.problems;
  const reason = wentUnanswered(failed.error) ? noAnswer : tell(texts, failed.error);
  return (
    <div className="failed" role="alert">
      <p className="error">{text} {reason}</p>
      <button type="button" className="secondary" onClick={onRetry}>{retry}</button>
    </div>
  );
}
