import type { HolesOf, Message } from '../write.ts';

export type Phrases = { readonly [code: string]: Message };
export type Kind = 'number' | 'list' | 'problem' | 'problems';

type Named<M> = Exclude<HolesOf<M>, 'count'>;
type Counted<M> = M extends string ? ('count' extends HolesOf<M> ? true : false) : true;

// Una lista, de textos o de problemas, entra solo en una frase con formas, como en el resto del catálogo. count no se declara: es siempre un número.
export type HoleKinds<C extends Phrases> = {
  readonly [Code in keyof C]?: { readonly [Name in Named<C[Code]>]?: C[Code] extends string ? Exclude<Kind, 'list' | 'problems'> : Kind } & { readonly count?: never };
};

export interface Problem {
  message: string;
  code?: string;
  values?: { readonly [hole: string]: unknown };
}

type KindOf<K, Code, Name> = Code extends keyof K ? (Name extends keyof K[Code] ? K[Code][Name] : 'text') : 'text';
type Holds<Wanted, Nested> = Wanted extends 'number'
  ? number
  : Wanted extends 'list'
    ? readonly string[]
    : Wanted extends 'problem'
      ? Nested
      : Wanted extends 'problems'
        ? readonly Nested[]
        : string;

export type Asked<C extends Phrases, K, Code extends keyof C, Nested> = { readonly [Name in Named<C[Code]>]: Holds<KindOf<K, Code, Name>, Nested> } & (Counted<C[Code]> extends true
  ? { readonly count: number }
  : unknown);

// Cada problema es una frase entera: unidos como una enumeración, la «y» del final quedaría dentro de una de ellas.
export const listed = (told: readonly string[]): string => told.join('; ');
