import type { Formats, PluralForms } from '../formats.ts';

export type Message = string | PluralForms;
export type Catalog = { readonly [key: string]: Message | Catalog };

type Holes<Text> = Text extends `${string}{${infer Name}}${infer Rest}` ? Name | Holes<Rest> : never;
export type HolesOf<M> = M extends string ? Holes<M> : Holes<M[keyof M]>;
type Value = string | number;
// Una frase con formas elige la suya por count, aunque no lo muestre. Solo ella recibe listas: así quien la usa dice también cuántos son, y cada idioma puede concordar.
type Values<M, Slot = never> = M extends string
  ? { readonly [Name in Holes<M>]: Value | Slot }
  : { readonly [Name in HolesOf<M>]: Value | readonly string[] | Slot } & { readonly count: number };

// Un elemento de la pantalla. No puede ser una lista: así parts() tampoco deja entrar una en una frase fija.
export type NotList = object & { readonly length?: never };

export interface Part<Slot> {
  key: string;
  part: string | Slot;
}

export interface Phrase<M> {
  (values: Values<M>): string;
  parts<Slot extends NotList>(values: Values<M, Slot>): Part<Slot>[];
}

type Write<M> = M extends string ? ([Holes<M>] extends [never] ? string : Phrase<M>) : Phrase<M>;
export type Written<C> = { readonly [Key in keyof C]: C[Key] extends Message ? Write<C[Key]> : Written<C[Key]> };
export type Shape<C> = { readonly [Key in keyof C]: C[Key] extends string ? string : C[Key] extends PluralForms ? PluralForms : Shape<C[Key]> };

// Un hueco va de una llave a la primera que cierra, igual que para Holes: el tipo y el motor ven los mismos.
export const HOLE = /\{([^}]*)\}/g;
const HAS_HOLE = /\{[^}]*\}/;

export const isForms = (node: Message | Catalog): node is PluralForms => typeof node === 'object' && typeof node.other === 'string';

export function holesOf(message: Message): string[] {
  const fixed = typeof message === 'string';
  const named = (fixed ? [message] : Object.values(message)).flatMap((text) => [...text.matchAll(HOLE)].map((hole) => hole[1]!));
  return [...new Set(fixed ? named : [...named, 'count'])];
}

function phrase(message: Message, { list, plural }: Formats) {
  const chosen = (values: Record<string, unknown>) => (typeof message === 'string' ? message : plural(values.count as number, message));
  const shown = (value: unknown) => (Array.isArray(value) ? list(value) : String(value));
  // La plantilla se recorre una sola vez: lo que se inserta sale como llegó, aunque traiga llaves.
  const write = (values: Record<string, unknown>) => chosen(values).replace(HOLE, (_, name: string) => shown(values[name]));
  write.parts = (values: Record<string, unknown>) => {
    const text = chosen(values);
    const parts: Part<object>[] = [];
    let from = 0;
    for (const hole of text.matchAll(HOLE)) {
      if (hole.index > from) parts.push({ key: `text-${parts.length}`, part: text.slice(from, hole.index) });
      const value = values[hole[1]!];
      // Un hueco conserva su clave aunque otro idioma lo cambie de lugar: así el elemento que lo ocupa no se desmonta.
      parts.push({ key: hole[1]!, part: typeof value === 'object' && value !== null && !Array.isArray(value) ? value : shown(value) });
      from = hole.index + hole[0].length;
    }
    if (from < text.length) parts.push({ key: `text-${parts.length}`, part: text.slice(from) });
    return parts;
  };
  return write;
}

// Los huecos de cada frase salen del español; que otro idioma tenga los mismos lo comprueba una prueba.
export function written<C>(catalog: Shape<C>, formats: Formats): Written<C> {
  const group = (nodes: Catalog): unknown => Object.fromEntries(Object.entries(nodes).map(([key, node]) => [key, write(node)]));
  const write = (node: Message | Catalog): unknown => {
    if (typeof node === 'string') return HAS_HOLE.test(node) ? phrase(node, formats) : node;
    return isForms(node) ? phrase(node, formats) : group(node);
  };
  // La raíz es un grupo aunque tenga una frase llamada other, como dice su tipo.
  return group(catalog as Catalog) as Written<C>;
}
