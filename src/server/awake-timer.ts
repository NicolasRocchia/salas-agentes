export interface AwakeTimer {
  restart(): void;
  stop(): void;
}

const SLICES = 10;
const LATE_MS = 1000;

// Cuenta tramos, no tiempo: suspender la PC suma uno solo. Si el último llega tarde da otro, porque al volver nadie pudo avanzar todavía.
export function awakeTimer(ms: number, expire: () => void): AwakeTimer {
  const sliceMs = ms / SLICES;
  let elapsed = 0;
  let wasLate = false;
  let dueAt = performance.now() + sliceMs;
  const slices = setInterval(() => {
    const now = performance.now();
    const late = now - dueAt >= LATE_MS;
    // Con dos atrasos seguidos vence igual: si no, con la PC muy cargada podría no vencer nunca.
    const justBack = late && !wasLate;
    wasLate = late;
    dueAt = now + sliceMs;
    elapsed += 1;
    if (elapsed < SLICES || justBack) return;
    clearInterval(slices);
    expire();
  }, sliceMs);
  return {
    restart() {
      elapsed = 0;
      dueAt = performance.now() + sliceMs;
      slices.refresh();
    },
    stop() {
      clearInterval(slices);
    },
  };
}
