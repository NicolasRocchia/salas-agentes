// Lejos del ámbar de «te toca», del verde de lo que salió bien, del rojo de lo que falló y de los grises.
export const COLORS = ['#e89468', '#8fb4ff', '#b9e48a', '#d79bf0', '#79d9f0', '#f08fae', '#a9ad4e', '#9c8ef0'];

// Los de la 0.5.0 que se confundían con ese verde y ese ámbar.
const REPLACED: Record<string, string> = { '#5fd0ae': '#b9e48a', '#e6d36a': '#79d9f0' };
const NEVER_USED = -1;

interface Entrant {
  id: string;
  adapter: string;
  color: string | null;
  present: number;
}

// Van por orden de entrada, para que alguien nuevo no le cambie el color a nadie. El guardado es solo el preferido.
export function roomColors(entrants: Entrant[]): Record<string, string | null> {
  const presentWith = new Map(COLORS.map((color) => [color, NEVER_USED]));
  const colors: Record<string, string | null> = {};
  for (const { id, adapter, color, present } of entrants) {
    if (adapter === 'human') {
      colors[id] = color;
      continue;
    }
    const fewest = Math.min(...presentWith.values());
    const free = COLORS.filter((option) => presentWith.get(option) === fewest);
    const preferred = REPLACED[color ?? ''] ?? color ?? '';
    const own = free.includes(preferred) ? preferred : free[0]!;
    presentWith.set(own, Math.max(fewest, 0) + present);
    colors[id] = own;
  }
  return colors;
}
