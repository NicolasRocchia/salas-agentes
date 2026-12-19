import { useEffect, useState } from 'react';
import { dayOf } from './days.ts';

const REFRESH_MS = 15_000;

function useClock(read: () => number): number {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setValue(read()), REFRESH_MS);
    return () => clearInterval(timer);
  }, [read]);
  return value;
}

const readToday = () => dayOf(Date.now());

export const useNow = () => useClock(Date.now);
export const useToday = () => useClock(readToday);
