// Van con Ctrl. En mayúscula, como se muestran.
export const GO_TO_KEY = 'K';
export const NEXT_WAITING_KEY = 'J';
export const SIDES_KEY = 'B';
export const SEARCH_KEY = 'F';

export const isKey = (event: { key: string }, letter: string) => event.key.toLowerCase() === letter.toLowerCase();

export const combo = (...keys: string[]) => keys.join('+');
