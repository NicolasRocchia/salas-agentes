import { useState } from 'react';
import { useProblem } from './useProblem.ts';

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useProblem();

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem('');
    try {
      await action();
    } catch (error) {
      setProblem({ error });
    } finally {
      setBusy(false);
    }
  };

  return { busy, problem, run };
}
