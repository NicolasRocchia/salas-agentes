import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, mergeConfig } from 'vite';
import config from '../vite.config.ts';

const vite = await createServer(
  mergeConfig(config, { server: { middlewareMode: true, ws: false, hmr: false }, appType: 'custom', logLevel: 'error' }),
);
after(() => vite.close());
const { Markdown } = (await vite.ssrLoadModule('/Markdown.tsx')) as { Markdown: ComponentType<{ text: string }> };
const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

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

test('solo los enlaces http y https se pueden abrir, y muestran su dirección', () => {
  const html = render(
    '[a](https://ejemplo.test/x) https://suelto.test [b](javascript:alert(1)) [c](file:///C:/x) [d](//malo.test) [e](src/a.ts) [f](#otra) yo@ejemplo.test',
  );
  const links = [...html.matchAll(/<a [^>]*>/g)].map(([tag]) => tag);
  assert.equal(links.length, 2);
  for (const link of links) assert.match(link, /title="https:\/\/[^"]+" target="_blank" rel="noopener noreferrer"/);
});
