import assert from 'node:assert/strict';
import { constants } from 'node:buffer';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandOutput, runCommand } from '../src/server/command.ts';
import { setLanguage } from '../src/shared/texts/index.ts';
import { onEnd, tempDir } from './helpers.ts';

type Part = [text: string, times: number];

const brief = (output: string) => output.replace(/(\p{L}|🇦🇷)\1{2,}/gu, (run, unit) => `${unit}×${run.length / unit.length}`);
const missing = (count: number) => `\n… (faltan ${count} caracteres del medio) …\n`;

function keptIn(text: string, size: number): string {
  const output = new CommandOutput();
  for (let at = 0; at < text.length; at += size) output.add(text.slice(at, at + size));
  return brief(output.toString());
}

function kept(...parts: Part[]): string {
  const text = parts.map(([piece, times]) => piece.repeat(times)).join('');
  const [atOnce, ...inPieces] = [text.length, 65_536, 4_099, 7].map((size) => keptIn(text, size));
  for (const other of inPieces) assert.equal(other, atOnce);
  return atOnce!;
}

test('de una salida larga se guardan el comienzo y el final, y la marca del medio cuenta lo que falta', () => {
  assert.equal(kept(['a', 10_000], ['b', 90_000]), 'a×10000b×90000');
  assert.equal(kept(['a', 10_000], ['x', 5], ['b', 90_000]), `a×10000${missing(5)}b×90000`);
  assert.equal(kept(['a', 10_000], ['ñ', 500_000], ['b', 90_000]), `a×10000${missing(500_000)}b×90000`);
});

test('el corte de una salida larga no parte un emoji, ni una letra con su acento, ni un salto de línea, y lo que deja afuera se cuenta', () => {
  assert.equal(kept(['a', 9_999], ['🐝', 1], ['b', 90_000]), `a×9999${missing(2)}b×90000`);
  assert.equal(kept(['a', 10_000], ['🐝', 1], ['b', 89_999]), `a×10000${missing(2)}b×89999`);
  assert.equal(kept(['a', 9_999], ['🐝', 1], ['ñ', 500_000], ['b', 90_000]), `a×9999${missing(500_002)}b×90000`);
  assert.equal(kept(['a', 10_000], ['ñ', 500_000], ['🐝', 1], ['b', 89_999]), `a×10000${missing(500_002)}b×89999`);
  assert.equal(kept(['a', 9_999], ['e\u0301', 1], ['b', 90_000]), `a×9999${missing(2)}b×90000`);
  assert.equal(kept(['a', 10_000], ['x', 3], ['e\u0301', 1], ['b', 89_999]), `a×10000${missing(5)}b×89999`);
  assert.equal(kept(['a', 9_999], ['\r\n', 1], ['b', 90_000]), `a×9999${missing(2)}b×90000`);
  assert.equal(kept(['a', 10_000], ['x', 1], ['\r\n', 1], ['b', 89_999]), `a×10000${missing(3)}b×89999`);
});

test('una fila de banderas no queda partida ni cambiada, aunque sea más larga que todo lo que se guarda', () => {
  assert.equal(kept(['a', 10_000], ['ñ', 50_000], ['🇦🇷', 30], ['b', 89_922]), `a×10000${missing(50_044)}🇦🇷×19b×89922`);
  assert.equal(kept(['a', 9_998], ['🇦🇷', 60_000], ['bb', 1]), `a×9998${missing(150_004)}🇦🇷×22499bb`);
});

test('con un carácter visible de cientos de miles de posiciones, el corte y la cuenta siguen bien', () => {
  assert.equal(kept(['a', 10_000], ['e' + '\u0301'.repeat(300_000), 1], ['b', 90_000]), `a×10000${missing(300_001)}b×90000`);
});

test('si al comienzo no entra ni un carácter visible entero, del comienzo no se guarda nada', () => {
  assert.equal(kept(['e' + '\u0301'.repeat(10_000), 1], ['x', 199_999], ['b', 90_000]), `${missing(210_000)}b×90000`);
});

test('un carácter visible de más de mil posiciones puede quedar partido: lo que se guarda no depende de lo que imprima el comando', () => {
  const output = new CommandOutput();
  output.add('a'.repeat(150_000) + '👩' + '\u0301'.repeat(2_000) + '\u200d👩' + 'b'.repeat(89_998));
  assert.equal(brief(output.toString()), `a×10000${missing(142_003)}👩b×89998`);
});

test('el medio de una salida no se guarda: una más larga que la cadena más larga que admite Node se recorta igual', () => {
  const chunk = 'a'.repeat(1_048_576);
  const times = Math.ceil(constants.MAX_STRING_LENGTH / chunk.length) + 1;
  const output = new CommandOutput();
  for (let added = 0; added < times; added++) output.add(chunk);
  assert.equal(brief(output.toString()), `a×10000${missing(chunk.length * times - 100_000)}a×90000`);
});

test('la salida de un comando que corre de verdad queda recortada igual', async (t) => {
  const dir = tempDir(t);
  const parts: Part[] = [['a', 9_999], ['🐝', 1], ['ñ', 500_000], ['b', 90_000]];
  writeFileSync(join(dir, 'imprime.mjs'), `for (const [text, times] of ${JSON.stringify(parts)}) process.stdout.write(text.repeat(times));`);
  const { output } = await runCommand(`"${process.execPath}" imprime.mjs`, { cwd: dir, tempDir: dir, signal: new AbortController().signal });
  assert.equal(brief(output), `a×9999${missing(500_002)}b×90000`);
});

test('la marca del medio dice en singular que falta un solo carácter, y sale en el idioma de la instalación', (t) => {
  assert.equal(kept(['a', 10_000], ['x', 1], ['b', 90_000]), 'a×10000\n… (falta 1 carácter del medio) …\nb×90000');
  setLanguage('en');
  onEnd(t, () => setLanguage('es'));
  assert.equal(kept(['a', 10_000], ['x', 1], ['b', 90_000]), 'a×10000\n… (1 character missing from the middle) …\nb×90000');
  assert.equal(kept(['a', 10_000], ['x', 5], ['b', 90_000]), 'a×10000\n… (5 characters missing from the middle) …\nb×90000');
});
