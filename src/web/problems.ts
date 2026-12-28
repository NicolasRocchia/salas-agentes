import { errors, holes } from '../shared/texts/errors/es.ts';
import { listed, type Kind, type Phrases } from '../shared/texts/errors/kinds.ts';
import { holesOf, type Message } from '../shared/texts/write.ts';

const MAX_DEPTH = 3;
// Para el error entero, con los que lleva adentro. Alcanza para el rechazo más grande de la revisión: 200 rutas de 1000 caracteres.
const MAX_VALUES = 2000;
const MAX_CHARS = 500_000;

type Kinds = { readonly [code: string]: { readonly [hole: string]: Kind } | undefined };
type Write = () => string;

interface Budget {
  values: number;
  chars: number;
}

export interface Received {
  message: string;
  code?: unknown;
  values?: unknown;
}

const own = (from: object, key: string): unknown => (Object.hasOwn(from, key) ? (from as Record<string, unknown>)[key] : undefined);

export const isProblem = (value: unknown): value is Received =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as Received).message === 'string';

const spend = (budget: Budget, chars: number): boolean => --budget.values >= 0 && (budget.chars -= chars) >= 0;

const FITS = {
  text: (value: unknown, budget: Budget) => typeof value === 'string' && spend(budget, value.length),
  number: (value: unknown, budget: Budget) => typeof value === 'number' && Number.isFinite(value) && spend(budget, String(value).length),
  list: (value: unknown, budget: Budget) => Array.isArray(value) && value.every((item) => typeof item === 'string' && spend(budget, item.length)),
};

// Lo que llega se lee contra la frase original: solo sus huecos, cada uno con su clase. Si algo no encaja o se pasa del tope, a cualquier altura, vale el mensaje entero de afuera:
// una explicación a medio traducir confunde más que una en otro idioma. Por eso no se escribe nada hasta haberlo leído todo.
export function describer(phrases: Phrases, kinds: Kinds) {
  const read = (said: object, { code, values }: Received, depth: number, budget: Budget): Write | null => {
    if (depth > MAX_DEPTH || typeof code !== 'string') return null;
    const original = own(phrases, code) as Message | undefined;
    const phrase = own(said, code);
    if (original === undefined || phrase === undefined) return null;
    if (typeof phrase === 'string') return () => phrase;
    if (typeof values !== 'object' || values === null) return null;
    const declared = own(kinds, code) ?? {};
    const filled: [string, unknown][] = [];
    const inner: [string, Write[]][] = [];
    for (const name of holesOf(original)) {
      const value = own(values, name);
      const kind = name === 'count' ? 'number' : ((own(declared, name) as Kind | undefined) ?? 'text');
      if (kind === 'problem' || kind === 'problems') {
        const nested = kind === 'problems' ? value : [value];
        if (!Array.isArray(nested)) return null;
        const writes: Write[] = [];
        for (const each of nested) {
          const write = isProblem(each) && spend(budget, 0) ? read(said, each, depth + 1, budget) : null;
          if (write === null) return null;
          writes.push(write);
        }
        inner.push([name, writes]);
      } else {
        if (!FITS[kind](value, budget)) return null;
        filled.push([name, value]);
      }
    }
    return () => (phrase as (values: object) => string)(Object.fromEntries([...filled, ...inner.map(([name, writes]) => [name, listed(writes.map((write) => write()))] as const)]));
  };
  return (said: object, problem: Received): string => read(said, problem, 1, { values: MAX_VALUES, chars: MAX_CHARS })?.() ?? problem.message;
}

export const describeProblem = describer(errors, holes);
