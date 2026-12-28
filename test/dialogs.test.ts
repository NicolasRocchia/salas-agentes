import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmClose, missingInterface, offerEditing, pickFolder, showStartFailure } from '../src/desktop/dialogs.ts';
import { setLanguage } from '../src/shared/texts/index.ts';

const es = {
  folder: 'Elegí la carpeta del repo',
  menu: ['Cortar', 'Copiar', 'Pegar', 'Seleccionar todo'],
  replying: ['Ana está respondiendo.', 'Ana y Beto están respondiendo.', 'Ana, Beto y Caro están respondiendo.'],
  detail: 'Si cerrás ahora, se corta la respuesta.',
  buttons: ['Cerrar igual', 'Seguir'],
  failed: 'No se pudo abrir Salas',
  alreadyOpen: 'Ya está abierta en otro lado, seguramente en una terminal con "npm start". Cerrala y volvé a intentar.',
  missing: 'Falta la interfaz en la instalación. Volvé a instalar Salas.',
};
const en: typeof es = {
  folder: 'Choose the repo folder',
  menu: ['Cut', 'Copy', 'Paste', 'Select all'],
  replying: ['Ana is replying.', 'Ana and Beto are replying.', 'Ana, Beto, and Caro are replying.'],
  detail: 'If you close now, any reply in progress is cut short.',
  buttons: ['Close anyway', 'Keep open'],
  failed: "Couldn't open Salas",
  alreadyOpen: "It's already open somewhere else, probably in a terminal running “npm start”. Close it and try again.",
  missing: 'The interface is missing from this installation. Reinstall Salas.',
};
const AGENTS = ['Ana', 'Beto', 'Caro'];
const WINDOW = 'la ventana';
const WRITING = { isEditable: true, selectionText: '', editFlags: { canCut: true, canCopy: true, canPaste: true } };

interface Item {
  role: string;
  label: string;
  enabled?: boolean;
  visible?: boolean;
}

interface Question {
  title: string;
  message: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

async function picking(canceled = false, filePaths = ['C:\\Salas\\repo']) {
  const asked: unknown[][] = [];
  const showOpenDialog = async (...request: unknown[]) => {
    asked.push(request);
    return { canceled, filePaths };
  };
  return { picked: await pickFolder({ showOpenDialog }, WINDOW), asked };
}

function offered(clicked: Parameters<typeof offerEditing>[1]) {
  const opened: { items: Item[]; popups: number }[] = [];
  const buildFromTemplate = (items: unknown[]) => {
    const menu = { items: items as Item[], popups: 0 };
    opened.push(menu);
    return { popup: () => void (menu.popups += 1) };
  };
  offerEditing({ buildFromTemplate }, clicked);
  return opened;
}

async function closing(thinking: string[], response = 1) {
  const asked: unknown[][] = [];
  const showMessageBox = async (...request: unknown[]) => {
    asked.push(request);
    return { response };
  };
  return { closes: await confirmClose({ showMessageBox }, WINDOW, 'Salas', thinking), asked };
}

const questionOf = async (thinking: string[]) => (await closing(thinking)).asked[0]![1] as Question;

function failure(appName: string, error: unknown, alreadyOpen: boolean): string[][] {
  const shown: string[][] = [];
  showStartFailure({ showErrorBox: (...box: string[]) => void shown.push(box) }, appName, error, alreadyOpen);
  return shown;
}

for (const [language, phrases] of [['es', es], ['en', en]] as const) {
  test(`con la pantalla en ${language}, los diálogos y el menú del escritorio salen en ese idioma`, async (t) => {
    t.after(() => setLanguage('es'));
    setLanguage(language);

    assert.deepEqual((await picking()).asked, [[WINDOW, { title: phrases.folder, properties: ['openDirectory'] }]]);
    assert.deepEqual(offered(WRITING).map(({ items }) => items.map(({ label }) => label)), [phrases.menu]);
    for (const [index, message] of phrases.replying.entries()) {
      assert.deepEqual((await closing(AGENTS.slice(0, index + 1))).asked, [
        [WINDOW, { type: 'question', title: 'Salas', message, detail: phrases.detail, buttons: phrases.buttons, defaultId: 1, cancelId: 1, noLink: true }],
      ]);
    }
    assert.deepEqual(failure('Salas', new Error('El puerto está ocupado.'), true), [[phrases.failed, phrases.alreadyOpen]]);
    assert.deepEqual(failure('Salas', missingInterface(), false), [[phrases.failed, `Error: ${phrases.missing}`]]);
  });
}

test('cada diálogo sale en el idioma que hay cuando se abre', async (t) => {
  t.after(() => setLanguage('es'));
  const opened: unknown[][] = [];
  for (const language of ['es', 'en', 'es'] as const) {
    setLanguage(language);
    opened.push([
      (await picking()).asked[0]![1],
      offered(WRITING)[0]!.items[0]!.label,
      (await questionOf(['Ana'])).message,
      failure('Salas', null, true)[0]![0],
      missingInterface().message,
    ]);
  }
  const inSpanish = [{ title: es.folder, properties: ['openDirectory'] }, es.menu[0], es.replying[0], es.failed, es.missing];
  assert.deepEqual(opened, [inSpanish, [{ title: en.folder, properties: ['openDirectory'] }, en.menu[0], en.replying[0], en.failed, en.missing], inSpanish]);
});

test('al elegir carpeta vale la primera, y ninguna si se cancela o no se eligió nada', async () => {
  const picked = [
    (await picking(false, ['C:\\Salas\\repo', 'C:\\Salas\\otro'])).picked,
    (await picking(true, ['C:\\Salas\\repo'])).picked,
    (await picking(false, [])).picked,
  ];
  assert.deepEqual(picked, ['C:\\Salas\\repo', null, null]);
});

test('el menú del texto se abre una vez sobre un campo o una selección: deja cortar y pegar solo donde se puede escribir y apaga lo que ahora no se puede hacer', () => {
  const clicked = (isEditable: boolean, selectionText: string, canCut: boolean, canCopy: boolean, canPaste: boolean) =>
    offered({ isEditable, selectionText, editFlags: { canCut, canCopy, canPaste } });
  const menuWith = (cut: boolean, copy: boolean, paste: boolean, visible: boolean) => [
    {
      items: [
        { role: 'cut', label: 'Cortar', enabled: cut, visible },
        { role: 'copy', label: 'Copiar', enabled: copy },
        { role: 'paste', label: 'Pegar', enabled: paste, visible },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
      popups: 1,
    },
  ];
  assert.deepEqual(clicked(false, 'hola', false, true, false), menuWith(false, true, false, false));
  assert.deepEqual(clicked(true, '', false, false, true), menuWith(false, false, true, true));
  assert.deepEqual(clicked(true, 'hola', true, true, false), menuWith(true, true, false, true));
  assert.deepEqual(clicked(false, 'hola', true, false, true), menuWith(true, false, true, false));
  assert.deepEqual(clicked(false, '', true, true, true), []);
});

test('al cerrar con un agente respondiendo, solo la respuesta «Cerrar igual» cierra, y «Seguir» es el botón elegido de entrada y el que vale si se cancela', async () => {
  const closes: boolean[] = [];
  for (const response of [0, 1, 2, -1]) closes.push((await closing(['Ana'], response)).closes);
  assert.deepEqual(closes, [true, false, false, false]);
  const { buttons, defaultId, cancelId } = await questionOf(['Ana']);
  assert.deepEqual([buttons[0], buttons[defaultId], buttons[cancelId]], ['Cerrar igual', 'Seguir', 'Seguir']);
});

test('si ningún agente está respondiendo, cierra sin preguntar', async () => {
  assert.deepEqual(await closing([]), { closes: true, asked: [] });
});

test('los nombres de quienes responden salen como llegaron: repetidos, con comas o con llaves', async () => {
  const messages = [
    (await questionOf(['Ana', 'Ana'])).message,
    (await questionOf(['Ana, la primera', 'Beto'])).message,
    (await questionOf(['Ana {count}', '{names}'])).message,
  ];
  assert.deepEqual(messages, ['Ana y Ana están respondiendo.', 'Ana, la primera y Beto están respondiendo.', 'Ana {count} y {names} están respondiendo.']);
});

test('si la app no pudo abrir por otro motivo, la caja muestra el error como llegó, con el nombre de la app en el título', () => {
  assert.deepEqual(failure('Salas', new Error('No se pudo leer la base.'), false), [['No se pudo abrir Salas', 'Error: No se pudo leer la base.']]);
  assert.deepEqual(failure('Salas de prueba', 'sin más datos', false), [['No se pudo abrir Salas de prueba', 'sin más datos']]);
  assert.deepEqual([failure('Salas', undefined, false), failure('Salas', null, false)], [[['No se pudo abrir Salas', 'undefined']], [['No se pudo abrir Salas', 'null']]]);
});
