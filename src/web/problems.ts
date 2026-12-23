import { errors, holes } from '../shared/texts/errors/es.ts';
import type { Kind, Phrases } from '../shared/texts/errors/kinds.ts';
import { holesOf, type Message } from '../shared/texts/write.ts';

const MAX_DEPTH = 3;

type Kinds = { readonly [code: string]: { readonly [hole: string]: Kind } | undefined };

export interface Received {
  message: string;
  code?: unknown;
  values?: unknown;
}

const own = (from: object, key: string): unknown => (Object.hasOwn(from, key) ? (from as Record<string, unknown>)[key] : undefined);

export const isProblem = (value: unknown): value is Received =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as Received).message === 'string';

const FITS = {
  text: (value: unknown) => typeof value === 'string',
  number: (value: unknown) => typeof value === 'number' && Number.isFinite(value),
  list: (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === 'string'),
};

// Lo que llega se lee contra la frase original: solo sus huecos, cada uno con su clase. Si algo no encaja, a cualquier altura, vale el mensaje entero de afuera: una explicación a medio traducir confunde más que una en otro idioma.
export function describer(phrases: Phrases, kinds: Kinds) {
  const told = (said: object, { code, values }: Received, depth: number): string | null => {
    if (depth > MAX_DEPTH || typeof code !== 'string') return null;
    const original = own(phrases, code) as Message | undefined;
    const phrase = own(said, code);
    if (original === undefined || phrase === undefined) return null;
    if (typeof phrase === 'string') return phrase;
    if (typeof values !== 'object' || values === null) return null;
    const declared = own(kinds, code) ?? {};
    const filled: [string, unknown][] = [];
    for (const name of holesOf(original)) {
      const value = own(values, name);
      const kind = name === 'count' ? 'number' : ((own(declared, name) as Kind | undefined) ?? 'text');
      if (kind === 'problem') {
        const inner = isProblem(value) ? told(said, value, depth + 1) : null;
        if (inner === null) return null;
        filled.push([name, inner]);
      } else {
        if (!FITS[kind](value)) return null;
        filled.push([name, value]);
      }
    }
    return (phrase as (values: object) => string)(Object.fromEntries(filled));
  };
  return (said: object, problem: Received): string => told(said, problem, 1) ?? problem.message;
}

export const describeProblem = describer(errors, holes);
