const WORD_BREAK = /[^\p{L}\p{N}]+/u;

function options(name: string): string[] {
  const words = name.split(WORD_BREAK).filter(Boolean);
  const [first = '?', ...rest] = [...words.join('')];
  const head = first.toUpperCase();
  const byWords = words.length > 1 ? [head + [...words[1]!][0]!.toUpperCase()] : [];
  return [...byWords, ...rest.map((letter) => head + letter.toLowerCase()), head];
}

export function initialsOf(name: string): string {
  return options(name)[0]!;
}

export function initialsByName(names: string[]): Map<string, string> {
  const taken = new Set<string>();
  const result = new Map<string, string>();
  for (const name of names) {
    const choices = options(name);
    const pick = choices.find((choice) => !taken.has(choice.toLowerCase())) ?? choices[0]!;
    taken.add(pick.toLowerCase());
    result.set(name, pick);
  }
  return result;
}
