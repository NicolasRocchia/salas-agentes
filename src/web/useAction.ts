import { useState } from 'react';

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem('');
    try {
      await action();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return { busy, problem, run };
}
