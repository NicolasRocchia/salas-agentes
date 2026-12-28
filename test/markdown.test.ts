import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, mergeConfig } from 'vite';
import { parseSections } from '../src/shared/sections.ts';
import config from '../vite.config.ts';

const vite = await createServer(
  mergeConfig(config, { server: { middlewareMode: true, ws: false, hmr: false }, appType: 'custom', logLevel: 'error' }),
);
after(() => vite.close());
const { Markdown } = (await vite.ssrLoadModule('/Markdown.tsx')) as { Markdown: ComponentType<{ text: string; links?: unknown }> };
const { linksOf } = (await vite.ssrLoadModule('/references.ts')) as typeof import('../src/web/references.ts');
// Por el mismo camino que la pantalla: importado directo sería otra copia, con su propio idioma.
const { setLanguage } = (await vite.ssrLoadModule(
  `/@fs/${fileURLToPath(new URL('../src/shared/texts/index.ts', import.meta.url)).replaceAll('\\', '/')}`,
)) as typeof import('../src/shared/texts/index.ts');
const render = (text: string, links?: unknown) => renderToStaticMarkup(createElement(Markdown, { text, links }));

test('muestra formato y conserva los saltos de línea simples', () => {
  const html = render('uno\ndos con **fuerza** y `x`\n\n- a\n- b\n\n| t |\n| - |\n| c |');
  assert.match(html, /uno\ndos/);
  for (const part of ['<strong>fuerza</strong>', '<code>x</code>', '<li>a</li>', '<td>c</td>']) assert.ok(html.includes(part), part);
  assert.match(render('```ts\nconst a = "<b>";\n```'), /<pre[^>]*><code class="language-ts">const a = &quot;&lt;b&gt;&quot;;\n<\/code><\/pre>.*Copiar/);
});

test('no carga imágenes ni interpreta HTML', () => {
  const html = render(
    '![gato](https://malo.test/?d=1)\n\n![ref][r]\n\n<img src="https://malo.test/2"><script>alert(1)</script>\n\n<iframe src="https://malo.test/3"></iframe>\n\n[r]: https://malo.test/4',
  );
  assert.doesNotMatch(html, /<(img|script|iframe)/);
  assert.match(html, /\[imagen: gato · https:\/\/malo\.test\/\?d=1\]/);
});

test('lo que la app escribe dentro de un texto sigue al idioma de la pantalla', (t) => {
  t.after(() => setLanguage('es'));
  const text = '![gato](https://malo.test/1)\n\n![](https://malo.test/2)\n\n```\nx\n```\n\nVer[^1].\n\n[^1]: Nota.';
  const spanish = render(text);
  const phrases = [
    ['[imagen: gato · https://malo.test/1]', '[image: gato · https://malo.test/1]'],
    ['[imagen: https://malo.test/2]', '[image: https://malo.test/2]'],
    ['title="Copiar el código"', 'title="Copy the code"'],
    ['>Copiar<', '>Copy<'],
    ['>Notas al pie<', '>Footnotes<'],
  ] as const;
  for (const [said] of phrases) assert.equal(spanish.split(said).length, 2, said);
  setLanguage('en');
  assert.equal(render(text), phrases.reduce((html, [said, translated]) => html.replace(said, translated), spanish));
});

test('solo los enlaces http y https se pueden abrir, y muestran su dirección', () => {
  const html = render(
    '[a](https://ejemplo.test/x) https://suelto.test [b](javascript:alert(1)) [c](file:///C:/x) [d](//malo.test) [e](src/a.ts) [f](#otra) yo@ejemplo.test',
  );
  const links = [...html.matchAll(/<a [^>]*>/g)].map(([tag]) => tag);
  assert.equal(links.length, 2);
  for (const link of links) assert.match(link, /title="https:\/\/[^"]+" target="_blank" rel="noopener noreferrer"/);
});

test('una nota al pie se ve una sola vez, la llamen o no', () => {
  assert.equal(render('## Notas\n\n[^1]: Borra **todo**.'), '<h2>Notas</h2>\n<p>[^1]: Borra <strong>todo</strong>.</p>');
  assert.match(render('[^uno]:\n    ```\n    rm\n    ```'), /^<p>\[\^uno\]: <\/p>.*<code>rm\n<\/code>/s);
  for (const text of ['Cuidado[^1].\n\n[^1]: Borra todo.', '[^1]: Borra todo.\n\nCuidado[^1].', 'Ver[^2].\n\n[^1]: Borra todo.\n\n[^2]: Cuidado[^1].']) {
    assert.equal(render(text).split('Borra todo.').length, 2, text);
    assert.match(render(text), /Notas al pie<\/h2>.*Borra todo\./s, text);
  }
  assert.equal(render('[^1]: Uno[^2].\n\n[^2]: Dos[^1].'), '<p>[^1]: Uno[^2].</p>\n<p>[^2]: Dos[^1].</p>');
  assert.match(render('Ver[^1].\n\n[^1]: Uno.\n\n[^1]: Otra.'), /<p>\[\^1\]: Otra\.<\/p>.*<p>Uno\. /s);
});

test('una sección abre los mismos enlaces que el documento entero', () => {
  const links = (html: string) => [...html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)</g)].map(([, href, name]) => `${name} ${href}`);
  const example = '[guia]: https://ejemplo.test/ejemplo';
  for (const other of [`\`\`\`md\n${example}\n\`\`\``, `    ${example}`, `- a\n\n     ~~~\n  ${example}\n     ~~~`, `<!--\n${example}\n-->`, `Así:\n${example}`]) {
    const content = `## Ejemplo\n${other}\n\n## Uso\nVer [manual][Guia], [b] y [c][].\n\n## Enlaces\n[guia]: https://ejemplo.test/real\n[b]:\n  https://ejemplo.test/b_(1)\n> [c]: <https://ejemplo.test/?a=1&amp;copy;=2> "Título"\n`;
    const all = linksOf(content);
    const opened = parseSections(content).sections.flatMap(({ text }) => links(render(text, all)));
    assert.deepEqual(opened, links(render(content)), other);
    assert.deepEqual(opened.slice(-3), ['manual https://ejemplo.test/real', 'b https://ejemplo.test/b_(1)', 'c https://ejemplo.test/?a=1&amp;copy;=2'], other);
  }
});

test('a una sección le llegan solo los enlaces que nombra', () => {
  const parsed: string[] = [];
  const definitions = ['guia', 'otro largo', 'manual'].map((identifier) => ({ type: 'definition', identifier, url: `https://${identifier[0]}.test` }));
  const processor = { parse: (text: string) => (parsed.push(text), { type: 'root', children: definitions }) };
  const add = linksOf('documento').call(processor as never) as unknown as (tree: unknown, file: string) => unknown;
  add({}, 'Ver [x][Otro\n> LARGO]');
  add({}, 'Sin enlaces.');
  assert.deepEqual(parsed, ['documento', '[otro largo]: <https://o.test>\n\nVer [x][Otro\n> LARGO]']);
});

test('pinta las menciones a quienes están en la sala, con la regla del servidor', async () => {
  const { mentionable } = (await vite.ssrLoadModule('/mentions.ts')) as typeof import('../src/web/mentions.ts');
  const people = mentionable([
    { name: 'Nico', adapter: 'human', color: null },
    { name: 'Claude', adapter: 'claude-code', color: '#f4a261' },
    { name: 'Claude-Code', adapter: 'external', color: '#8ab4f8' },
  ]);
  const paint = (text: string) => renderToStaticMarkup(createElement(Markdown as ComponentType<{ text: string; people: unknown }>, { text, people }));
  const claude = '<span class="mention" style="color:#f4a261">';
  const code = '<span class="mention" style="color:#8ab4f8">';
  assert.equal(paint('hola @Claude.'), `<p>hola ${claude}@Claude</span>.</p>`);
  assert.equal(paint('@Claude-Code y @claude, @CLAUDE'), `<p>${code}@Claude-Code</span> y ${claude}@claude</span>, ${claude}@CLAUDE</span></p>`);
  assert.equal(paint('**@Claude** y @Nico'), `<p><strong>${claude}@Claude</span></strong> y <span class="mention you">@Nico</span></p>`);
  for (const plain of ['`@Claude`', '@types/node', '@Vigia no está', 'yo@Claude.test', '[@Claude](https://ejemplo.test)']) {
    assert.doesNotMatch(paint(plain), /class="mention/, plain);
  }
  assert.match(paint('```\n@Claude\n```'), /<code>@Claude\n<\/code>/);
  assert.doesNotMatch(render('@Claude'), /mention/);
  const odd = mentionable([{ name: 'Raro', adapter: 'external', color: 'red; background: url(https://malo.test)' }]);
  assert.equal(renderToStaticMarkup(createElement(Markdown as ComponentType<{ text: string; people: unknown }>, { text: '@Raro', people: odd })), '<p><span class="mention">@Raro</span></p>');
});
