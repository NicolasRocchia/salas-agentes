import { errors, type holes } from '../shared/texts/errors/es.ts';
import { listed, type Asked, type HoleKinds, type Phrases, type Problem } from '../shared/texts/errors/kinds.ts';
import { texts } from '../shared/texts/index.ts';
import { holesOf, type Written } from '../shared/texts/write.ts';

// El texto de un error puede cambiar o traducirse: lo que el programa decida según el error, que lo decida por el código.
export type ErrorCode = keyof typeof errors;

export class RequestError extends Error {
  readonly statusCode: number;
  readonly code: string | undefined;
  readonly values: Problem['values'];

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }

  get problem(): Problem {
    return { message: this.message, ...(this.code && { code: this.code }), ...(this.values && { values: this.values }) };
  }
}

// No se exporta, para que un código no se ponga a mano al construir un error: sale de su frase.
class Coded extends RequestError {
  override readonly code: string;
  override readonly values: Problem['values'];

  constructor(statusCode: number, message: string, code: string, values?: Problem['values']) {
    super(statusCode, message);
    this.code = code;
    this.values = values;
  }
}

type Given<C extends Phrases, K, Code extends keyof C> = Asked<C, K, Code, RequestError>;
// El código y sus valores se piden juntos: con el código sin estrechar no se sabría qué valores pide.
type Call<C extends Phrases, K> = {
  [Code in keyof C & string]: keyof Given<C, K, Code> extends never ? [code: Code] : [code: Code, values: Given<C, K, Code>];
}[keyof C & string];
// Sin sus literales, una frase no dice qué huecos tiene y dejaría llamar sin valores.
type Literal<C> = { readonly [Key in keyof C]: string extends C[Key] ? never : C[Key] extends string ? C[Key] : Literal<C[Key]> };

// K es solo de tipos: una lista de rechazos se distingue de una de textos por lo que trae.
const areRefusals = (value: unknown): value is readonly RequestError[] => Array.isArray(value) && value.every((each) => each instanceof RequestError);
const saidIn = (value: unknown): unknown =>
  value instanceof RequestError ? value.message : areRefusals(value) ? listed(value.map(({ message }) => message)) : value;
const sentIn = (value: unknown): unknown => (value instanceof RequestError ? value.problem : areRefusals(value) ? value.map(({ problem }) => problem) : value);

// El mensaje sale en el idioma de la instalación: es lo que lee un agente y lo que queda guardado. La pantalla lo rehace con el código y los valores.
// Las frases se piden al rechazar y no al cargar el módulo: el idioma se resuelve después, al arrancar.
export function refusals<C extends Phrases, K extends HoleKinds<C>>(phrases: C & Literal<C>, said: () => Written<C>) {
  const originals: Phrases = phrases;
  return (statusCode: number, ...call: Call<C, K>): RequestError => {
    const [code, given] = call as readonly [string, { readonly [hole: string]: unknown }?];
    const phrase = (said() as { readonly [code: string]: string | ((values: object) => string) })[code]!;
    if (typeof phrase === 'string') return new Coded(statusCode, phrase, code);
    const held = holesOf(originals[code]!).map((name) => [name, given![name]] as const);
    const message = phrase(Object.fromEntries(held.map(([name, value]) => [name, saidIn(value)])));
    return new Coded(statusCode, message, code, Object.fromEntries(held.map(([name, value]) => [name, sentIn(value)])));
  };
}

export const refusal = refusals<typeof errors, typeof holes>(errors, () => texts().errors);
