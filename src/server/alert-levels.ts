import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { ALERT_LEVELS, type AlertLevel } from '../shared/types.ts';

export class AlertLevels {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  of(roomId: string): AlertLevel {
    const saved = this.#read()[roomId];
    return ALERT_LEVELS.find((level) => level === saved) ?? 'all';
  }

  set(roomId: string, level: AlertLevel): void {
    const temporary = `${this.#path}.nuevo`;
    writeFileSync(temporary, JSON.stringify({ ...this.#read(), [roomId]: level }));
    renameSync(temporary, this.#path);
  }

  #read(): Record<string, unknown> {
    try {
      const saved = JSON.parse(readFileSync(this.#path, 'utf8'));
      return typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? saved : {};
    } catch {
      return {};
    }
  }
}
