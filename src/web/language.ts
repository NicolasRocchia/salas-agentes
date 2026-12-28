import { isLanguage, type Language } from '../shared/texts/index.ts';

const RETRY_MS = 1000;
const ANSWER_MS = 10_000;

async function asked(signal: AbortSignal): Promise<unknown> {
  const response = await fetch('/api/language', { cache: 'no-store', signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Sin respuesta no hay en qué idioma dibujar: vuelve a preguntar hasta que Salas conteste.
export async function installedLanguage(
  ask: (signal: AbortSignal) => Promise<unknown> = asked,
  wait: (ms: number) => Promise<void> = pause,
  patience = ANSWER_MS,
): Promise<Language> {
  for (;;) {
    // Con plazo: un pedido que quedara colgado dejaría la pantalla en blanco sin volver a preguntar.
    const answer = await ask(AbortSignal.timeout(patience)).catch(() => null);
    const language = (answer as { language?: unknown } | null)?.language;
    if (isLanguage(language)) return language;
    await wait(RETRY_MS);
  }
}
