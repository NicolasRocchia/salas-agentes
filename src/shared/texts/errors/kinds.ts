import type { HolesOf, Message } from '../write.ts';

export type Phrases = { readonly [code: string]: Message };
export type Kind = 'number' | 'list' | 'problem';

type Named<M> = Exclude<HolesOf<M>, 'count'>;
type Counted<M> = M extends string ? ('count' extends HolesOf<M> ? true : false) : true;

// Una lista entra solo en una frase con formas, como en el resto del catálogo. count no se declara: es siempre un número.
export type HoleKinds<C extends Phrases> = {
  readonly [Code in keyof C]?: { readonly [Name in Named<C[Code]>]?: C[Code] extends string ? Exclude<Kind, 'list'> : Kind } & { readonly count?: never };
};

export interface Problem {
  message: string;
  code?: string;
  values?: { readonly [hole: string]: unknown };
}

type KindOf<K, Code, Name> = Code extends keyof K ? (Name extends keyof K[Code] ? K[Code][Name] : 'text') : 'text';
type Holds<Wanted, Nested> = Wanted extends 'number' ? number : Wanted extends 'list' ? readonly string[] : Wanted extends 'problem' ? Nested : string;

export type Asked<C extends Phrases, K, Code extends keyof C, Nested> = { readonly [Name in Named<C[Code]>]: Holds<KindOf<K, Code, Name>, Nested> } & (Counted<C[Code]> extends true
  ? { readonly count: number }
  : unknown);
