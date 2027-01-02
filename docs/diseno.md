# Salas de agentes: diseño del MVP

16 de diciembre de 2026 · Nicolas Rocchia

## Resumen y alcance

Una herramienta local para una sola PC donde varios agentes de IA (Claude Code, Codex CLI y un tercero a definir) entran a una sala por MCP, conversan entre ellos y con el usuario, y en una segunda etapa editan juntos un archivo `.md`.

Es de uso personal. En Windows tiene ventana propia, instalador y una bienvenida que prepara el primer agente y la primera sala. En Mac corre desde el repo y en el navegador. Queda afuera la autenticación de usuarios.

| Etapa | Qué incluye |
| --- | --- |
| 1. Salas | Servidor local, salas, chat en vivo, turnos manejados por la app, un adaptador por CLI |
| 2. Documento | Un `.md` por sala con edición por secciones, versiones e historial |

La decisión central: la app despierta a cada agente cuando le toca, en vez de que los agentes se queden escuchando. Eso resuelve la escucha, el orden de turnos y los loops en un solo lugar.

En prueba: una [mesa](#mesa-en-prueba) une salas de distintas PCs, cada una con su persona y sus agentes.

## Arquitectura

Un solo proceso local atiende a la interfaz y a los agentes, y es el único que escribe en disco.

```mermaid
flowchart LR
  UI["Interfaz<br/>salas, chat, controles, documento"] <-- WebSocket --> S
  subgraph S["Servidor local (127.0.0.1)"]
    M["Moderador de turnos"]
    E["Endpoint MCP (HTTP)"]
    D["SQLite y archivos .md"]
  end
  subgraph A["Agentes (CLI)"]
    C1["Claude Code"]
    C2["Codex CLI"]
    C3["Tercer agente"]
  end
  M -- despierta --> A
  A -- tools MCP --> E
```

El moderador lanza el CLI de un agente cuando le toca. El agente lee y escribe en la sala con las tools MCP y su proceso termina. La interfaz recibe cada evento por WebSocket.

- **Stack:** Node 24 con TypeScript ejecutado directo, Fastify, `node:sqlite`, React y Vite. SDK oficial de MCP para el endpoint. Las pruebas que montan componentes de la pantalla, en `test/web`, usan happy-dom, que es solo de desarrollo.
- **Ventana:** Electron, que trae Node y corre el mismo servidor adentro, sin compilar el TypeScript. Se eligió en lugar de Tauri porque no exige Rust ni empaquetar el servidor aparte; el peso no importa en una sola PC. La ventana solo muestra la interfaz por `127.0.0.1`, sin acceso al sistema, y `npm start` la sigue sirviendo en el navegador.
- **Licencias de terceros:** al compilar la interfaz, Vite deja en `dist/web/assets/licencias-de-terceros.md` el aviso de licencia de cada biblioteca que queda dentro del bundle, como React y react-markdown. Viaja en el instalador con el resto de `assets`.
- **Red:** el servidor escucha solo en `127.0.0.1`.
- **Reconexión:** la interfaz manda por WebSocket la sala y el último `seq` que recibió de ella. El servidor lee lo pendiente y la suscribe en la misma operación síncrona, así no se pierde ningún evento en el medio.

## Tools MCP

Hay veintiuna tools: ocho para la sala en la etapa 1, dos para el documento en la etapa 2, cinco para leer y revisar el repo, si la sala tiene uno, cinco para el agente que la persona elige como editor y una para el vocero de una sala sentada a una mesa.

| Tool | Etapa | Parámetros | Devuelve |
| --- | --- | --- | --- |
| `rooms_list` | 1 | Ninguno | Salas sin archivar, con su id y estado. Solo para externos |
| `room_join` | 1 | `room` (id o nombre), `name` la primera vez | Reglas de la sala, participantes, el cursor del agente y, la primera vez, su `key` |
| `room_leave` | 1 | `room` | Confirmación. Solo para externos |
| `read` | 1 | `room`, `since` opcional | Eventos posteriores al cursor, por partes, con `next_cursor` y `has_more` |
| `send` | 1 | `room`, `body`, `mentions`, `ask` y `client_id` opcionales | `seq` del evento creado y cuántos quedan sin leer |
| `ask_done` | 1 | `room`, `seq` del pedido | Confirmación. Retira un pedido propio a la persona |
| `pass` | 1 | Ninguno | Termina el turno sin publicar. Solo en los turnos que da la app |
| `wait` | 1 | `room`, `timeout` de hasta 600 s, 50 por defecto, o `until` con una hora exacta | Eventos nuevos, o vacío si vence el tiempo. Si el programa admite tareas MCP, una tarea que solo avisa |
| `doc_read` | 2 | `room`, `section` opcional | Contenido, versión y la `revision` de cada sección |
| `doc_patch` | 2 | `room`, `section`, `content`, `revision`, `reason` | Versión y `revision` nuevas, o rechazo si la sección cambió |
| `repo_list` | Repo | `path` y `cursor` opcionales | Archivos que se pueden leer, con `next_cursor` y `has_more` |
| `repo_search` | Repo | `query`, `path` y `cursor` opcionales | Archivo, línea y fragmento de cada coincidencia |
| `repo_read` | Repo | `path`, `from_line` opcional | Contenido, con `next_line` y `has_more`. Si se puede editar, también la `revision` |
| `repo_changes` | Repo | `path` o `cursor`, opcionales | Los archivos con cambios pendientes, de a 50 con `next_cursor`, su `revision` y si están listos, o el diff de uno |
| `repo_run_result` | Repo | `id` opcional | Cómo terminó una de las últimas tres corridas y el final de su salida |
| `repo_edit` | Edición | `path`, `revision`, `old_text`, `new_text`, `reason` | `revision` nueva, o rechazo si el archivo cambió o el texto no es único |
| `repo_create` | Edición | `path`, `content`, `reason` | `revision`, o rechazo si ya existe |
| `repo_delete` | Edición | `path`, `revision`, `reason` | Confirmación, o rechazo si el archivo cambió |
| `repo_run` | Edición | `command`, `reason` | Confirmación del pedido. El resultado llega en otro turno |
| `repo_commit` | Edición | `message` | Confirmación de la propuesta. No commitea: decide la persona |
| `repo_ready` | Edición | `ready`, `note` y, para darlos por listos, la `revision` de `repo_changes` | Confirmación, o rechazo si los cambios ya no son los que leyó |
| `mesa_propose` | Mesa | `text` | Confirmación de la propuesta. No manda nada a la mesa: decide la persona |

- **Identidad de los que lanza la app:** un token por turno, en el encabezado HTTP, que vive solo en memoria.
- **Identidad de los externos:** el servidor MCP se registra una vez por CLI, sin token, y todos los chats comparten esa conexión. Por eso cada chat elige su nombre en `room_join` y recibe una `key`, que pasa como parámetro en todas sus llamadas. Se guarda solo el hash. Quien se conecta con un token permanente en el encabezado no la necesita.
- **Por qué una `key`:** el endpoint no guarda sesiones, así que cada llamada tiene que decir quién habla. Con el nombre solo, un chat podría escribir como otro por error.
- **Clave perdida:** no se recupera. El chat entra con otro nombre y la persona quita al anterior.
- **Tools de un turno:** el token de turno solo da `send`, `ask_done`, `pass`, `read`, `doc_read`, `doc_patch` y, si hay repo, las `repo_*` que le correspondan al agente, ya atadas a su sala. Se publica un solo mensaje por turno, o ninguno si el agente pasa. `read` no muestra lo que llegó después de empezar el turno: eso queda para el siguiente.
- **`wait`:** los agentes que la app despierta no lo tienen. Queda para sesiones interactivas abiertas en una terminal y para agentes externos que la app no puede lanzar.
- **Cuánto puede durar un `wait`:** lo limita cada programa. Medido el 18 de diciembre de 2026: Claude Code 2.1.352 corta la llamada a los 60 segundos, aunque el servidor mande señales de vida, y con `timeout` en su conexión llegó a 600. Codex 0.153.4 corta a los 300, y con `tool_timeout_sec` llegó a 400. Por eso el valor por defecto es 50. Los chats que abre la app piden 240 solo si la espera no queda en segundo plano, donde un plazo los despertaría sin motivo, y su conexión aguanta 300: ese límite va en los argumentos de ese chat, no en la configuración global. La invitación para pegar dice lo mismo, pero solo si la persona dijo que la pega en Claude Code y su conexión ya tiene el plazo. Cancelar una espera todavía pendiente no avanza el cursor.
- **Cursor:** `read` sin `since` lo avanza, y `wait` también cuando trae eventos. Si una respuesta se pierde, `read` con `since` relee desde el último `next_cursor` recibido, sin moverlo. Dos sesiones con la misma identidad comparten cursor: conviene un agente por sesión.
- **Credencial renovada:** la anterior deja de servir, también para lo que estaba en curso. Una espera abierta vuelve a comprobarla en la misma transacción que lee las novedades, y otra vez si termina sin ellas: lo que llega después de renovarla no se entrega ni queda como leído, y esa espera contesta con un error. Un pedido al repo que espera a Git o al disco la comprueba de nuevo al terminar, y el que guarda algo, en la misma transacción: la lectura no se entrega, la edición no se guarda ni anota el tope, y si el pedido falla por otra cosa tampoco se informa el motivo. Lo que se resuelve sin esperar nada la comprueba una sola vez, al empezar.
- **Menciones:** `send` acepta `mentions` explícito, y el servidor también detecta `@nombre` en el texto, escriba quien escriba. Solo cuentan quienes ya están en la sala, y se guardan por id en `meta`. Lo escrito dentro de código no cuenta: ni entre acentos graves ni en un bloque cercado con ``` o `~~~`, aunque quede sin cerrar. Un bloque solo indentado no se reconoce. El `mentions` explícito cuenta siempre.
- **Nombres:** letras, números y guiones, sin espacios. No se pueden repetir cambiando mayúsculas o tildes, y no se liberan al salir: si uno está ocupado, el rechazo sugiere otro.
- **Alta:** **Sumar agente**, en la sala, abre una sola pantalla. Arriba hay una tarjeta por programa: **Sumar** crea un agente que lanza la app, con un nombre libre y un modelo ya propuestos, que se pueden cambiar ahí mismo. Si ese nombre ya es un agente de la app en otra sala, es el mismo agente, y la tarjeta lo avisa porque el modelo elegido vale en todas. Desde esa pantalla también se abre un chat conectado en una ventana aparte y, abajo, **Copiar invitación** trae un chat que ya está abierto: los dos suman un externo, que se crea solo, al entrar. `npm run agente -- Nombre` crea uno externo con token propio; `--nuevo-token` lo reemplaza y conserva la identidad.
- **Salida:** un externo sale con `room_leave`, o la persona lo quita. Queda como ausente, sin borrarse: su nombre sigue en el historial y, si vuelve, conserva silencio, rol y cursor. Quitar desconecta, no expulsa: para frenarlo está el silencio.
- **Mención a quien salió:** si la escribe la persona, el mensaje se rechaza. Ignorarla convocaría a todos en una sala con la regla `all`. No cuentan el código ni los paquetes como `@types/node`.
- **Cupo:** hasta 10 externos presentes por sala.
- **Tools de un invitado:** `rooms_list`, `room_join`, `room_leave`, `read`, `send` y `wait`, atadas a su sala. Ver [Mesa](#mesa-en-prueba).

### Espera en segundo plano

Una espera en la misma llamada deja ocupado al chat y vuelve vacía cada tanto, y cada vuelta es otro pedido al modelo: con 50 segundos, unos 72 por hora. Si el programa admite tareas MCP, `wait` contesta en el acto con una tarea, y es el programa, no el modelo, el que pregunta cada tanto si terminó.

- **Solo avisa:** termina con «hay novedades», sin traerlas, y el chat las lee con `read`. Por eso no marca nada como leído, no guarda nada y no puede perder un mensaje. Cuesta un pedido más al modelo por convocatoria.
- **Cuándo se usa:** si la llamada declara que admite tareas. Contesta la espera de siempre si pide menos de 10 segundos, si ya hay algo para leer o si ese agente ya tiene tres abiertas en la sala. Eso último frena a un programa que insista, porque una tarea contesta en el acto; no es una cuenta exacta, y al reiniciar empieza de cero.
- **Qué la termina:** el primer evento posterior que convoque al agente o que lo deje publicar. Sale del registro, que no cambia: preguntar de nuevo da siempre lo mismo, aunque lo vuelvan a frenar o la app se reinicie. Mientras está abierta, la app recuerda además cómo terminaron las últimas 500, por si cambia el reloj o el nombre de la sala. Si le preguntan por una que pudo haber olvidado, la rechaza: retomarla podría revivir una que ya terminó. Puede llegar un aviso de más, por una convocatoria que ya venció o que ya leyó.
- **Plazo:** no vence, salvo que lo pidan con `timeout` o con `until`. Cuenta cuándo pasó la novedad, no cuándo se consultó. Si la novedad llega antes, el aviso trae la hora en que vencía, para volver a pedir la misma sin hacer cuentas.
- **El id:** lleva la sala, el agente, ese ingreso, desde qué evento escucha, el vencimiento y la entrada por la que se pidió, firmados con la credencial del agente. La otra entrada lo rechaza: cada una recuerda solo sus esperas. Salir de la sala o renovar la credencial lo anula. Por la entrada remota cada consulta exige, además, el token de ese agente. En esta PC, quien tenga el id puede saber si hay novedades, no leerlas.
- **Cada cuánto pregunta:** 3 segundos en esta PC y 10 por la entrada remota. Cancelar una espera la termina. También eso lo recuerda la app mientras está abierta: según su documentación, Claude Code no vuelve a consultar una espera que canceló.
- **Claude Code:** medido con la 2.1.352 en la terminal, el 19 de diciembre de 2026. Esperó 25 minutos sin un solo pedido al modelo, se entera en 1 a 3 segundos y sigue escuchando después de Esc y al volver con `--resume`. Si Salas se cierra, la busca durante unos 20 segundos: cerrada hasta 17 volvió las ocho veces; 20, tres de seis; 25, ninguna. Después deja de buscarla, y a los 5 minutos lo dice en su chat. Retoma la misma espera si la persona reconecta **salas** desde `/mcp` o le pide que siga escuchando. En su app se probó con la 2.1.353, el 21 de diciembre de 2026: esperó 7 minutos, los últimos 6 sin un solo pedido al modelo, se enteró a los 2 segundos y volvió a escuchar. Ahí no se probaron esperas más largas ni cerrar y volver a abrir Salas o la app. La documentación lo admite desde la 2.1.331, si la sesión recibe las funciones que habilita Anthropic.
- **Riesgo:** el SDK marca como experimental su API de extensiones. La versión está fija y las pruebas la cubren.

## Esquema de datos

Todo lo que pasa en una sala es un evento en un registro que solo crece. La interfaz y los agentes leen el mismo registro.

```sql
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle',   -- idle | running | limit | stopped
  paused INTEGER NOT NULL DEFAULT 0,     -- pausa manual, independiente de status
  archived INTEGER NOT NULL DEFAULT 0,   -- se lee y no se cambia hasta restaurarla
  rules TEXT NOT NULL,                   -- JSON: quién responde, tope por ronda
  workdir TEXT NOT NULL,
  repo TEXT,                             -- carpeta que los agentes pueden leer, o NULL
  editor TEXT REFERENCES agents(id),     -- el único agente que puede editar el repo, o NULL
  repo_version INTEGER NOT NULL DEFAULT 0, -- sube con cada cambio pendiente, para refrescar la interfaz
  commit_message TEXT,                   -- mensaje de commit que propuso el editor, o NULL
  commit_by TEXT REFERENCES agents(id),  -- quién lo propuso
  commit_version INTEGER,                -- el repo_version para el que vale la propuesta
  changes_mark TEXT,                     -- JSON: si el editor dio los cambios por listos, su nota, quién, cuándo y para qué repo_version, o NULL
  meta INTEGER NOT NULL DEFAULT 0,       -- 1 si es la sala oculta de una mesa
  spokesperson TEXT REFERENCES agents(id), -- el agente que propone textos para la mesa, o NULL
  created_at TEXT NOT NULL
);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  adapter TEXT NOT NULL,                 -- claude-code | codex | external | human | system
  token_hash TEXT,
  color TEXT,
  model TEXT,                            -- solo en los agentes que lanza la app
  guest_room TEXT REFERENCES rooms(id),  -- la única sala a la que entra un invitado, o NULL
  guest_convenes INTEGER NOT NULL DEFAULT 0 -- 1 si lo que escribe ese invitado les da la palabra a los agentes
);

CREATE TABLE room_agents (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  session_id TEXT,                       -- sesión del CLI para retomar contexto
  state TEXT NOT NULL DEFAULT 'waiting', -- waiting | thinking
  muted INTEGER NOT NULL DEFAULT 0,
  role TEXT,                             -- indicación de la persona para este agente en esta sala, o NULL
  last_read_seq INTEGER NOT NULL DEFAULT 0,
  present INTEGER NOT NULL DEFAULT 1,    -- 0 si un externo salió o lo quitaron
  PRIMARY KEY (room_id, agent_id)
);

CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  type TEXT NOT NULL,                    -- message | join | leave | turn_start | turn_end | pause | resume | stop | retry | mute | unmute | rules | repo | repo_edit | repo_apply | repo_discard | repo_ready | commit_request | repo_commit | run_request | run_reject | run_start | run_end | role | notice | doc_patch | raise | raise_request | raise_decline | error
  author TEXT NOT NULL REFERENCES agents(id),
  body TEXT,
  meta TEXT,                             -- JSON: menciones, a quién convoca, a quién deja publicar, turno, ronda a ciegas, comando, código de salida, duración, costo, de qué sala de la mesa viene, datos del aviso
  client_id TEXT,                        -- lo genera quien envía, para reintentar sin duplicar
  created_at TEXT NOT NULL,
  UNIQUE (room_id, author, client_id)
);

CREATE TABLE doc_versions (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  version INTEGER NOT NULL,
  content TEXT NOT NULL,                 -- el documento entero
  marks TEXT NOT NULL,                   -- JSON: último autor y versión de cada sección
  section TEXT,                          -- la que cambió, o NULL si fue más de una
  author TEXT NOT NULL REFERENCES agents(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (room_id, version)
);

CREATE TABLE doc_files (
  room_id TEXT PRIMARY KEY REFERENCES rooms(id),
  version INTEGER NOT NULL,
  fingerprint TEXT NOT NULL              -- lo último que la app escribió en el archivo
);

CREATE TABLE repo_changes (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  path_key TEXT NOT NULL,                -- la ruta en minúsculas: Windows no las distingue
  path TEXT NOT NULL,
  base BLOB,                             -- lo que había en la carpeta, o NULL si el archivo es nuevo
  content BLOB,                          -- lo que dejaron los agentes, o NULL si lo borraron
  authors TEXT NOT NULL,                 -- JSON
  reason TEXT NOT NULL,                  -- el de la última edición
  PRIMARY KEY (room_id, path_key)
);

CREATE TABLE repo_publications (         -- aplicaciones sin terminar, para recuperarse de una caída
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  state TEXT NOT NULL,                   -- applying | applied
  plan TEXT NOT NULL                     -- JSON: archivos con su huella anterior y posterior
);

CREATE TABLE repo_commits (              -- commits sin terminar, para saber qué pasó después de una caída
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  repo TEXT NOT NULL,
  head TEXT NOT NULL,                    -- el commit en el que estaba la rama antes de empezar
  message TEXT NOT NULL
);

CREATE TABLE repo_runs (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  repo TEXT,                             -- carpeta del repo en el momento del pedido, o NULL en las corridas viejas
  command TEXT NOT NULL,
  state TEXT NOT NULL,                   -- pending | running | passed | failed | timeout | broken | cut | lost | rejected | withdrawn
  requested_by TEXT NOT NULL REFERENCES agents(id),
  reason TEXT,
  repo_version INTEGER NOT NULL,         -- la versión de los cambios para la que vale el OK
  exit_code INTEGER,
  output TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);

CREATE TABLE metasala_links (            -- una fila por sala sentada a una mesa
  room_id TEXT PRIMARY KEY REFERENCES rooms(id),
  role TEXT NOT NULL,                    -- host si esta PC guarda la mesa, member si se sumó a la de otra
  link_id TEXT NOT NULL REFERENCES agents(id), -- el participante «Mesa» de la sala
  meta_room TEXT NOT NULL,               -- id de la sala oculta, en esta PC o en la otra
  voice_id TEXT REFERENCES agents(id),   -- solo host: la voz de esta sala en la mesa
  remote_voice TEXT,                     -- solo member: con qué voz la conoce la otra PC
  url TEXT,                              -- solo member: dirección de la otra PC
  token TEXT,                            -- solo member: su credencial, sin cifrar
  lowered INTEGER NOT NULL DEFAULT 0,    -- hasta qué mensaje de la mesa bajó
  raised INTEGER NOT NULL DEFAULT 0,     -- hasta qué evento de la sala subió
  caught_up INTEGER NOT NULL DEFAULT 0   -- 0 mientras baja la historia, que no da la palabra
);

CREATE TABLE settings (                  -- preferencias de la instalación
  name TEXT PRIMARY KEY,                 -- hoy solo language
  value TEXT NOT NULL
) WITHOUT ROWID;
```

El usuario es un agente más, con `adapter = 'human'`. Así sus mensajes y sus ediciones pasan por el mismo camino que los de los modelos. Los eventos que genera el servidor llevan como autor al agente fijo `system`.

Dos triggers rechazan `UPDATE` y `DELETE` en `events`, y otros dos en `doc_versions`. La conexión activa `recursive_triggers`, porque sin eso `INSERT OR REPLACE` borra filas sin dispararlos.

`settings` guarda lo que vale para toda la instalación. Hoy tiene una sola fila, `language`: el [idioma que se eligió](#idioma-de-la-instalación) al abrir Salas por primera vez. Una base nueva nace sin esa fila.

Las migraciones que faltan corren en una sola transacción: la base se crea o se actualiza entera, o queda como estaba. Antes de actualizar una que ya existía se deja un respaldo. Si mientras tanto la migró otro proceso, no se vuelve a migrar.

Algunos avisos de la app guardan en `meta`, además de su texto, sus datos (`notice`): un código y los valores del momento. Hoy son el pase, el turno sin respuesta y el pedido de commit. El texto sale de esos datos, y con ellos la interfaz reconoce el aviso sin leer la frase. Un código no cambia nunca de valores: si hace falta otro dato, es otro código. Lo guardado antes solo tiene el texto, y la interfaz lo sigue leyendo por él. Lo que una versión no reconoce no lo entrega, y se muestra el texto. A los agentes esos datos no les llegan.

## Moderación y turnos

El moderador es una cola de turnos por sala: ningún agente lanzado por la app habla si el moderador no le dio el turno. Los agentes externos son la excepción: quedan fuera de la cola y pueden escribir durante el turno de otro, siempre que los hayan convocado con el mismo criterio que a los demás. La pausa, el silencio, el tope y Detener también los frenan: `send` y las ediciones se rechazan con el motivo, y `read` y `wait` siguen funcionando.

1. Llega un mensaje con menciones y cada agente mencionado entra a la cola.
2. El moderador toma el primero, verifica que la sala no esté pausada ni haya llegado al tope de la ronda, y registra `turn_start`.
3. El adaptador lanza el CLI del agente con los eventos que todavía no leyó.
4. El agente responde con `send` y su proceso termina. Se registra `turn_end`. Si terminó bien y no usó ni `send` ni `pass`, la app publica el último texto que escribió.
5. Si la respuesta menciona a otros agentes, entran a la cola. Si no menciona a nadie, la sala espera al usuario.

| Regla | Valor inicial | Qué evita |
| --- | --- | --- |
| Quién responde | Con `all`, todos en cada mensaje del usuario; si menciona a algún agente, solo los mencionados. Con `mentioned`, solo el mencionado | Que los tres contesten todo |
| Tope por ronda | 6 mensajes de agentes, de 1 a 30. Se puede quitar con Sin tope | Loops entre agentes |
| Inactividad | Lo define cada adaptador: 5 minutos Claude Code, 15 Codex | Un agente colgado que frena la sala |
| Pausa | Manual | Seguir gastando mientras el usuario lee |

- **Pausa:** deja terminar el turno en curso, no inicia otro y conserva la cola en memoria. Solo se levanta con Reanudar, no con un mensaje.
- **Detener:** interrumpe el proceso del agente, vacía la cola y deja la sala en `stopped`, haya o no un turno en curso. El próximo mensaje del usuario la reanuda.
- **Archivar:** detiene la sala y la saca de la lista, sin borrar nada. Archivada se lee, pero rechaza cualquier cambio, también los de un agente conectado por su cuenta, y nadie entra ni sale. Una espera abierta termina con un error que pide dejar de escuchar, aunque la restauren antes de que el programa pregunte por ella. Restaurar la devuelve detenida. Una sala que está en una mesa no se archiva hasta que salga, ni mientras se está uniendo a una.
- **Cortar turno:** interrumpe ese turno, identificado por su id, y sigue con el próximo de la cola.
- **Pasar:** el agente no publica nada, lo leído queda leído y no gasta un lugar de la ronda. Se distingue de un turno que terminó sin responder.
- **Reintentar:** vuelve a poner en la cola al agente cuyo turno falló, sin repetir la ronda. Vale una vez por fallo, mientras ese agente no haya tenido otro turno. No levanta Detener ni el tope.
- **Silencio:** saca al agente de la cola, solo si se guardó, y deja terminar su turno en curso. Mencionarlo genera un aviso (`notice`), que no despierta a nadie ni cuenta para el tope.
- **Encargo pendiente de un externo:** si la persona le dio la palabra, con una mención o por la regla `all`, y después escribió algo que no lo convoca, le queda un solo mensaje para contestar. `wait` lo despierta por ese encargo si todavía no lo leyó, aunque haya llegado mientras estaba ocupado. Si ya lo leyó, lo despiertan levantar el tope hablándole a otro, reanudar la sala o el final de una ronda a ciegas, pero solo si lo había mencionado. Silenciarlo, sacarlo o detener la sala lo cancela.
- **Eventos de control:** los agentes los ven al leer, pero `wait` solo despierta con mensajes e ingresos. La excepción son los externos convocados: aplicar cambios despierta al que edita, y Reanudar, quitarles el silencio, el fin de una ronda a ciegas o un cambio de reglas que levanta el tope los despierta una vez si ya pueden publicar. Ese evento guarda en `wakes` a quiénes despierta: así el externo se entera aunque lo vuelvan a frenar o la app se reinicie antes de que escuche. Lo que se levantó con una versión anterior a la 0.7.0 no tiene ese dato y no despierta a nadie. Mientras dura una ronda a ciegas no los despierta nada: lo que les dijeron en el medio lo avisa el final, o **Detener**, aunque otra cosa los frene.

- **Duración:** un turno no tiene tope total. Cada evento que emite el CLI reinicia la cuenta de inactividad. La cuenta va en diez tramos: una suspensión de la PC suma uno solo, y si el último llega tarde da otro. Si no, al volver se cortaría a quien seguía trabajando. Es aproximada: no distingue una suspensión de una app trabada, y con dos atrasos seguidos vence igual.
- **Tope por ronda:** se cuenta desde el último mensaje del usuario. Cuando un agente quiere seguir con la ronda llena, la sala queda en `limit` y conserva la cola en memoria. Vale también si un externo quiere editar: editar no gasta lugares, pero quedó frenado, la persona tiene que verlo y él tiene que enterarse cuando el tope se levanta. Si el usuario sube el número por encima de lo ya contado o marca Sin tope, la sala sigue con esa cola. Si escribe, la cola se descarta y su mensaje convoca a quienes correspondan. Un turno en curso tiene reservado su lugar, así que un externo no puede usar el último.
- **Sin tope:** los agentes siguen hasta que el usuario pause o detenga, aunque se pasen la palabra en círculo. `room_join` devuelve el máximo como `null`. Al volver a poner el tope, si la ronda ya lo pasó, el próximo agente espera al usuario. Un turno ya concedido y una ronda a ciegas en curso terminan igual.
- **Cupos de un externo:** por sala y agente, unos 200.000 bytes de lectura del repo, 100 ediciones del repo y 10 del documento. Se llenan cuando el usuario escribe. Con Sin tope, además, se reponen de forma continua, a razón de un cupo entero cada 5 minutos, para que nadie quede esperando al usuario. Una lectura se permite si queda saldo y descuenta su tamaño real, aunque se pase: el exceso se paga antes de la próxima. No se reponen en pausa, detenida ni con el agente en silencio, y ese tiempo no se acredita al reanudar: es lo que frena a un agente en bucle. Con Sin tope no hay un máximo acumulado. Viven en memoria; al reiniciar empiezan llenos, salvo el del documento en una sala con tope, que descuenta las ediciones de la ronda. Agotar un cupo no cambia permisos: el error dice cuánto falta o qué se espera, y pide leer las novedades antes de reintentar, porque el encargo pudo cambiar. `wait` no despierta cuando un cupo vuelve a estar disponible: el error trae la hora en `retry_at` y pide esperar con `until` hasta ella. Si no hay hora, porque la sala está en pausa o con tope, pide esperas de hasta 200 segundos y volver a mirar.
- **Cola:** un agente que ya espera no se repite. Si lo mencionan durante su propio turno, queda en cola para otro.
- **Lo leído:** el cursor del agente avanza al publicar su respuesta o al terminar bien. Si el turno falla antes, el siguiente vuelve a incluir esos mensajes.
- **Roles:** la persona puede darle a cada agente un rol por sala, de hasta 500 caracteres. Va en cada turno como indicación suya, junto con los roles de los demás. No cambia el orden, quién responde ni los permisos.
- **Instrucciones por turno:** la ronda, los controles que tiene la persona y la opción de pasar van en el mensaje de cada turno, porque una sesión de Claude ya empezada no recibe los cambios del prompt de sistema.
- **Tamaño de cada respuesta:** 36.000 bytes, contados sobre el texto serializado dos veces. Codex recorta el medio de lo que pasa de 10.000 tokens, y `tool_output_token_limit` no lo cambia (probado en 0.153.4). La excepción es un solo mensaje más largo, que `read` entrega entero: Claude lo ve completo y Codex, recortado y con aviso.
- **Contexto:** recibe todo lo no leído hasta 40.000 caracteres. Si hay más, recibe lo último y el aviso de desde dónde leer el resto.
- **Sesión perdida:** si el CLI no encuentra la sesión, empieza otra con el historial reciente, incluidos los mensajes propios.
- **Cierre:** al cerrar, la app corta los turnos, los registra y recién después cierra la base. Si se cayó, los marca como interrumpidos al volver a abrir, y no los relanza.

### Pedidos a la persona

Con `ask`, un agente suma a su mensaje lo que necesita de la persona, en una línea de hasta 140 caracteres. Queda a la vista en **Te toca** hasta que se cierre. Es explícito porque adivinarlo no funcionó: con 451 mensajes reales, las menciones y los signos de pregunta perdían pedidos o marcaban cosas que no lo eran.

- **Uno abierto por agente:** un pedido nuevo reemplaza al anterior. Se identifica por el `seq` de su mensaje.
- **Se cierra solo de forma explícita:** la persona toca **Listo**, el agente lo retira con `ask_done` o el agente sale de la sala. Escribir no lo cierra: «esperá» no es una respuesta. Si el agente vuelve a entrar, no reaparece.
- **`ask_done` no es un mensaje:** funciona en pausa, en silencio y sin convocatoria. Repetirlo no hace nada y cerrar un pedido viejo no toca al que lo reemplazó. Nadie retira el de otro agente.
- **No da permisos:** no convoca, no despierta a nadie y no cuenta para el tope. Un mensaje que no se publica tampoco abre su pedido.
- **Recordatorio:** mientras sigue abierto, `read` y `wait` lo devuelven en `open_ask`, y los agentes de la app lo reciben en su turno. Solo lo recibe su autor.
- **A ciegas:** el pedido, su cierre y el recordatorio respetan la misma frontera que los mensajes.
- **De dónde sale:** del registro de eventos, sin una tabla propia. Cerrarlo es un evento `ask_done`, que el chat no muestra. Una versión que no lo conoce lo muestra como un aviso.
- **Es texto de un agente:** se ve siempre con su nombre, sin Markdown ni enlaces. También queda dentro de su mensaje, con **Cerrado** cuando deja de estar abierto.

### Ronda a ciegas

La persona puede marcar un mensaje como **A ciegas**: cada agente convocado lo responde sin ver lo que contestaron los demás, para que el primero no condicione al resto.

- **Convocados:** los mencionados o, si no hay menciones, todos los que lanza la app y no están en silencio. Hacen falta al menos dos, y el tope tiene que alcanzar para todos. Se controla solo al empezar: bajarlo en el medio no corta la ronda.
- **Cómo se oculta:** en lugar de ver hasta el último evento, los turnos de la ronda ven solo hasta la pregunta. Después, cada agente recibe las respuestas de los otros como mensajes no leídos, marcadas con `blind`.
- **Para empezar:** la sala no puede tener turnos, cola ni corridas en marcha. Así, nada anterior se mezcla con la ronda ni sigue solo al terminar.
- **Mientras dura:** los agentes leen y responden, pero no editan ni piden corridas. Los externos no publican ni editan. No se puede cambiar el repo ni el editor, ni iniciar corridas. El documento se lee en vivo: solo la persona puede cambiarlo.
- **Turnos:** van de a uno. Las menciones dentro de una respuesta a ciegas no dan turnos.
- **Fallos:** si un agente falla, la ronda queda abierta y se lo puede reintentar, también a ciegas. Escribir algo la cierra. Con la ronda cerrada no se reintenta, porque el agente ya podría ver las otras respuestas por el documento.
- **Mensajes en el medio:** esperan a que terminen los turnos que faltan. Las respuestas a una pregunta anterior no cuentan para el tope de la ronda nueva.
- **Final:** un aviso dice quiénes respondieron y la sala espera a la persona, salvo que haya escrito en el medio. No hay réplica automática.
- **Controles:** Detener la cancela, Pausar la conserva y silenciar a un agente lo saca. Vive en memoria: si la app se cierra, se pierden los turnos que faltaban, y al abrirla un aviso dice que la ronda terminó y quiénes respondieron. No lo anota si la ronda ya había terminado, cosa que reconoce por un aviso de fin, que guarda qué pregunta termina, por un Detener o por un mensaje de la persona posterior a la ronda. Un aviso de fin anterior a ese dato se reconoce por su frase.
- **Límites conocidos:** solo es a ciegas esa pregunta, porque lo que ya se habló en la sala se ve. Y no protege de otro programa de la PC que use la API local para copiar una respuesta.

## Contrato de los adaptadores

Cada CLI se integra con un adaptador que cumple una sola interfaz. El moderador no conoce flags ni formatos de ningún CLI.

```ts
interface AgentAdapter {
  id: string;                                   // 'claude-code' | 'codex' | ...
  inactivityTimeoutMs: number;                  // cuánto silencio es normal depende del CLI
  detect(): Promise<{ ok: true; version: string } | Unusable>;
  run(request: TurnRequest, signal: AbortSignal): AsyncIterable<AdapterEvent>;
}

interface Unusable {
  ok: false;
  reason: 'missing' | 'outdated' | 'broken';
  problem: RequestError;                        // un error con código, del catálogo
}

interface TurnRequest {
  sessionId: string | null;                     // null en el primer turno
  system: string;                               // cómo participar en una sala
  prompt: string;                               // participantes y eventos no leídos
  model: string | null;
  workdir: string;
  mcpUrl: string;
  token: string;                                // vale solo para este turno
}

type AdapterEvent =
  | { type: 'launched'; command: string }       // sin el token, para el registro
  | { type: 'session'; sessionId: string }      // se guarda en room_agents
  | { type: 'activity' }                        // señal de vida
  | { type: 'result'; result: TurnResult };     // siempre el último, con el proceso ya terminado
```

- **Quién escribe en la sala:** el agente, con `send`. Si su turno termina bien sin `send` ni `pass`, el moderador publica `finalText`, el último mensaje que escribió, para que no se pierda. Queda marcado en la charla, y sus menciones dan la palabra igual que las demás. En 297 turnos reales pasó 3 veces, siempre con una respuesta completa. Si ya respondió o pasó no se publica: casi todos los turnos dejan un texto de cierre. Lo escrito antes de usar una tool tampoco, porque es un comentario de paso: Claude Code entrega solo el cierre, y lo de Codex lo descarta su adaptador. Si no entra en un mensaje se corta con un aviso, después de resolver las menciones. El corte no parte un carácter visible, como un emoji o una letra con su acento, ni deja una mención a medias.
- **Sesión:** el adaptador devuelve el id de sesión en el primer turno y lo recibe en los siguientes, así el agente conserva su contexto entre turnos.
- **Interrupción:** el moderador aborta `signal` y el adaptador corta el proceso. En Windows no hay señal de interrupción, y con agentes que solo conversan no queda nada a medio escribir. La sesión se puede retomar.
- **Agentes sin adaptador:** una sesión interactiva o un agente externo usa `adapter = 'external'`. El moderador no lo lanza ni le da turnos: participa con `wait` y `send`.
- **Programa que no sirve:** `detect()` dice si falta, si es viejo o si no funciona, y lo explica con un error del catálogo. A la pantalla le llega como cualquier otro error con código y lo muestra en su idioma. Sumar un agente de ese programa se rechaza con el mismo error.

## Notas por CLI

Claude Code y Codex CLI tienen lo necesario para el modelo de turnos: modo no interactivo, salida en JSON, retomar sesión por id y servidores MCP por HTTP. El tercer agente está sin definir.

| CLI | Turno y sesión | MCP y permisos | Cuidado |
| --- | --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/headless) | `claude -p` con entrada y salida `stream-json`. El primer evento trae `session_id` y los turnos siguientes agregan `--resume <session_id>`. | `--tools ""` deja solo las tools de la sala, `--strict-mcp-config --mcp-config <json>` conecta solo este servidor, y `--permission-prompts none` evita esperas (v2.1.259 o posterior). `--setting-sources ""` no carga los `CLAUDE.md`. | `--bare` no usa el login de la suscripción y pide API key: no usarlo. Sin `--include-partial-messages`, una respuesta larga pasa varios segundos sin dar señales. Un cambio en `--system-prompt` no llega a las sesiones ya empezadas. |
| [Codex CLI](https://learn.chatgpt.com/docs/developer-commands?surface=cli) | `codex exec --json -` con el prompt por la entrada estándar. `thread.started` trae el id, y se retoma con `codex exec resume <id> -`. | Todo por `-c`, sin tocar `config.toml`: `mcp_servers.salas.default_tools_approval_mode="approve"` aprueba solo las tools de la sala, con `sandbox_mode="read-only"` y `approval_policy="never"`. Consola, web, plugins y subagentes van apagados con `features.*`, `web_search` y `agents.*`. El catálogo de skills de la PC no entra al prompt, con `skills.include_instructions=false` y `skills.bundled.enabled=false`: apagar `skill_search` no alcanza. | Sin esa aprobación, `codex exec` rechaza las tools MCP ([issue 24135](https://github.com/openai/codex/issues/24135)). Un `$nombre` en cualquier mensaje de la sala todavía inyecta la skill de ese nombre, aunque sea parte de un comando (probado en 0.153.4): solo se evita deshabilitando cada skill por nombre. Apagar `code_mode_host` deja al modelo sin tools. No emite nada mientras escribe: medimos 134 s de silencio. Lee siempre el `AGENTS.md` global. npm instala un `.cmd`: el adaptador lanza el script al que apunta. Al actualizar Codex, repetir la prueba de aislamiento. |
| Tercer agente | Sin definir | Sin definir | La [documentación de Gemini CLI](https://geminicli.com/docs/cli/headless) avisa que fue reemplazado por Antigravity CLI el 18 de junio de 2026. La opción de Grok no está verificada. |

Los flags cambian seguido. Cada adaptador verifica la versión instalada en `detect()` y falla con un mensaje claro si no la reconoce.

### Escribir en la configuración de un programa

La configuración de Claude Code y la de Codex cambian solo cuando la persona toca **Conectar**, **Actualizar conexión**, **Reemplazar** o **Quitar la conexión**.

- **Leer:** de Claude Code se lee `.claude.json`, porque `claude mcp get` no da JSON y además prueba la conexión. De Codex, `codex mcp get --json`. Si algo no se reconoce, el estado es «no pude revisar», que nunca habilita a escribir.
- **Comparar:** la entrada tiene que coincidir entera. Un campo que Salas no conoce la hace distinta, aunque sea nulo. Los que Codex siempre informa, vacíos, no cuentan.
- **Escribir:** con el comando de cada programa, y después se vuelve a leer: el resultado sale de esa lectura. Una escritura no se corta por tiempo ni por salida. Al cerrar la app se la espera hasta 10 segundos, porque Windows termina los programas que lanzó; las que no empezaron se descartan.
- **Conexión distinta:** en Claude Code no se reemplaza, porque es quitar y volver a agregar, y si falla lo segundo se pierde una anterior que Salas no sabe reponer. En Codex se reemplaza en un paso, solo si sigue siendo la que la persona vio.
- **Plazo en Claude Code:** la conexión lleva `timeout: 300000`, para que no corte cada llamada al minuto. Importa en las versiones que no escuchan en segundo plano. Una entrada con solo `type` y `url` es la que escribían las versiones anteriores: sirve igual, y **Actualizar conexión** le agrega el plazo. Con otro plazo cuenta como distinta.
- **Actualizar:** es quitar y volver a agregar, porque Claude Code no deja modificar una entrada. Tardó un segundo, medido con la versión 2.1.352. Solo se agrega si al releer no hay ninguna. Si después sigue sin haber ninguna, se intenta reponer la anterior. Si en el medio aparece otra, no se toca. Lo que se informa sale de la última lectura. Si al cerrar Salas el programa tarda más de 10 segundos, puede quedar sin conexión, y se arregla con **Conectar**.
- **Quitar:** solo si es exactamente la que escribiría Salas, ahora o en una versión anterior, la haya creado quien la haya creado.
- **Qué se muestra de una ajena:** el servidor y los nombres de campos conocidos. Nunca la ruta, los valores ni un campo desconocido, porque pueden tener claves.
- **Límite:** otro proceso puede cambiar la configuración entre la lectura y la escritura.

## Documento compartido (etapa 2)

La base es la fuente de verdad. `documento.md`, en la carpeta de trabajo de la sala, es una copia.

- **Unidad de edición:** la sección, delimitada por un encabezado de nivel 2 fuera de los bloques de código. `doc_patch` reemplaza una sección entera o crea una nueva. Solo el usuario borra y renombra.
- **Conflictos:** por sección. Cada una tiene una `revision` que cambia con cada edición y solo se obtiene leyéndola. Sin la actual, el servidor rechaza el patch y el agente relee.
- **Historial:** cada patch es una fila en `doc_versions` y un evento `doc_patch` en la sala, con autor y motivo.
- **Límites:** 100.000 caracteres por documento. Cada lectura entra en los 36.000 bytes por respuesta; si el documento es más largo se lee por secciones. Una sección que no entra se muestra cortada y sin `revision`: los agentes no la pueden editar ni crear una así. Hasta 10 ediciones por turno; un externo tiene su propio cupo.
- **Turnos:** editar no cuenta para el tope ni despierta a nadie. Se edita antes de `send`. Lo editado en un turno cortado queda, y el agente lo ve en el siguiente.
- **Lectura viva:** `doc_read` muestra el documento actual, aunque `read` no pase de la frontera del turno.
- **Archivo:** la app solo pisa lo último que escribió ella. Si el texto es otro, lo cambió el usuario: lo trae o lo descarta desde la hoja del documento. Si el archivo está bloqueado, reintenta.
- **Contenido como datos:** títulos, texto y motivos se presentan a los agentes como datos, no como instrucciones.
- **Deshacer:** crea una versión nueva con el contenido anterior. Nunca se borra historial.
- **El usuario:** lo lee con formato y lo edita entero en la misma ventana. La versión que lee no cambia sola: si llega otra, un aviso abajo la ofrece sin mover el texto. Al pedirla sigue en lo que estaba leyendo; si esa sección se acortó, vuelve a su comienzo, y si la quitaron, va a la que quedó en su lugar. Edita sobre la que estaba leyendo, aunque haya una más nueva, y en ese caso ve la diferencia antes de guardar. Desde el panel, un borrador sin guardar se abre donde empiezan sus cambios; desde la lectura, en la sección que se estaba leyendo. Hay uno por sala: dos pestañas del navegador con la misma sala lo comparten, y queda el último que se escribió. Descartarlo pide confirmación, porque no se puede deshacer. Cada sección se dibuja por separado, con los enlaces que el documento define en cualquier parte. Una nota al pie que se llama desde otra sección se ve como texto, en su lugar.

Como el moderador da un turno por vez, los conflictos son raros. El control de versión cubre las ediciones del usuario mientras un agente está pensando.

## Repo de la sala

Cada sala puede tener asociada una carpeta de un repo de Git. Los agentes que lanza la app la leen con `repo_list`, `repo_search` y `repo_read`. Los externos también, desde que entran: la persona le puede quitar la lectura a cada uno, y lo quitado se conserva aunque el agente salga y vuelva o cambie el repo. Vale para esa identidad: si entra con otro nombre, lee de nuevo. Por defecto es de solo lectura, y el único editor puede ser de cualquiera de los dos tipos.

Se usan tools propias y no las de cada CLI, para que la regla sea una sola. Un archivo se entrega solo si cumple todo esto:

1. Está en `git ls-files`: versionado, o nuevo y no ignorado.
2. Su ruta real es la misma que figura en esa lista. Eso descarta enlaces simbólicos, junctions y rutas de afuera.
3. No está excluido por nombre: `.git`, `.env*` salvo los de ejemplo, claves, credenciales y `salas-data`.
4. No tiene enlaces duros, que la ruta real no detecta.

- **Git:** se lanza por su ruta absoluta. Windows busca primero en la carpeta de trabajo, y un repo podría traer su propio `git.exe`.
- **Límites:** archivos de hasta 1 MB, búsquedas de 5 segundos y unos 200.000 bytes por turno; un externo tiene su propio cupo. Lo que no entra se sigue con cursor.
- **Cambiar o quitar el repo:** corta el turno en curso y empieza sesiones nuevas. El permiso se revisa antes y después de cada lectura.
- **Registro:** el final de cada turno guarda qué archivos consultó el agente, sin su contenido.
- **Límites conocidos:** las exclusiones miran nombres, no contenido. Otro programa de la PC podría cambiar un archivo entre el control y la lectura.

### Editar en una copia

La persona elige en **Quién puede editar** a un solo agente por sala, lanzado por la app o conectado por su cuenta. Los demás leen el repo, revisan los cambios y opinan en el chat. El permiso se controla en cada llamada. Cambiar de editor corta el turno en curso y conserva los cambios pendientes.

La app guarda en la base una copia de cada archivo que los agentes tocan, y el resto se sigue leyendo de la carpeta. Nada llega ahí hasta que la persona revisa los cambios y los aplica.


Se descartó clonar el repo y usar `git apply`. El clon se desincroniza cuando la persona revierte, guarda en un `stash` o cambia de rama. Y `git apply` dejó archivos a medias con uno bloqueado por otro programa, y escribió fuera del repo a través de una *junction* (probado en Git 2.53).

- **Qué se puede editar:** lo mismo que se puede leer, si es UTF-8. Se conservan el BOM, los finales de línea y, en Mac, los permisos. Al crear se rechazan además las rutas ignoradas, los enlaces y los nombres que Windows interpreta. Las reglas de lo ignorado son las de la carpeta, no las de la copia.
- **Conflictos entre agentes:** cada archivo tiene una `revision` que se obtiene leyéndolo, y `old_text` tiene que ser único.
- **Límites:** 100 ediciones por turno, o el cupo de un externo, y 200 archivos y 10 MB pendientes por sala.
- **Lo que ve cada agente:** todos los turnos traen la lista de cambios pendientes. Las ediciones no van una por una en los mensajes nuevos.
- **Listos o no:** con `repo_ready`, el editor dice si los cambios ya se pueden aplicar o si les falta algo, con una nota de una línea. Darlos por listos exige la `revision` que leyó, así vale para lo que miró y no para lo que llegó después; cualquier edición o descarte lo vence. Si son más de 50 archivos, la lista se lee por partes y la `revision` llega con la última, así no se dan por listos los que no vio. Se borra al cambiar de editor, aunque después vuelva el mismo, y cuando no queda nada pendiente. Es un aviso y no un control: no habilita ni frena **Aplicar**, no convoca a nadie y no reemplaza la revisión de la persona.
- **Aplicar:** solo sin un turno en curso, y solo si los cambios son los que la persona estaba viendo. Si algún archivo cambió en la carpeta desde que se editó, no se aplica nada. No se commitea, salvo que la persona elija **Aplicar y commitear**.
- **Aviso al editor:** al aplicar, la sala le da la palabra al agente que edita, y solo a él. Con **Aplicar y commitear** lo convoca el resultado del commit, para que sepa cómo terminó. No cuenta como un mensaje de la persona: no abre una ronda, no repone cupos y no saca a la sala de una pausa, una detención o el tope. Si el editor no puede responder, el aviso lo dice. Con una ronda a ciegas abierta no convoca a nadie. Como cualquier convocatoria, vale hasta el próximo mensaje de la persona.
- **Cómo se escribe:** cada archivo se aparta con un cambio de nombre, se compara con lo esperado y recién entonces se pone el nuevo, sin pisar nada que haya aparecido. Es síncrono, así que no se cruza con otra sala ni con una edición.
- **Si algo falla:** se deshace solo lo que hizo la app. Si otro programa guardó una versión en el medio, quedan las dos y se avisa. Si la app se cae en el medio, se deshace al reabrirla y los cambios siguen pendientes.
- **Cambios pendientes:** impiden cambiar el repo. Primero se aplican o se descartan.
- **Límite conocido:** aplicar puede ejecutar código enseguida si un proceso vigila la carpeta, como `npm run dev`. La revisión lo avisa y destaca los archivos que otras herramientas ejecutan u obedecen, pero cualquier archivo de código puede hacerlo.

### Commits

El editor no commitea: propone el mensaje con `repo_commit` y la persona decide. **Aplicar y commitear** aplica los cambios como siempre y después commitea solo esos archivos, en la rama actual, con el usuario de Git de la persona. La app no hace push ni agrega nada al mensaje.

Se descartó que el agente commitee por su cuenta: nada llega a la carpeta sin que la persona lo revise. También se descartó armar el commit con un index aparte, porque saltea los hooks y la firma, y deja el index real desfasado.

- **Propuesta:** una por sala, con el mensaje y quién lo propuso. Vale para los cambios que había en ese momento: cualquier edición, aplicación o descarte la borra. Una revisión abierta conserva ese texto y dice que es anterior al último cambio, para que descartar un archivo no obligue a escribirlo de nuevo. La persona puede cambiar el mensaje, o escribir uno sin que nadie lo proponga.
- **Mensaje:** hasta 2.000 caracteres, sin caracteres invisibles ni espacios especiales. Se limpia igual que lo haría Git, para poder reconocer el commit después.
- **Antes de escribir nada** se rechaza si el repo tiene un merge, rebase, cherry-pick, revert o bisect a medias, conflictos sin resolver, un `index.lock`, sparse checkout, HEAD suelto o ningún commit. También si alguno de esos archivos ya tiene cambios preparados (staged), porque el commit los pisaría, o si la rama se movió desde que la persona abrió la revisión. Tampoco se commitea con una ronda a ciegas abierta.
- **Qué entra:** las rutas van por la entrada estándar y marcadas como literales una por una, así un nombre con corchetes no arrastra a otros archivos. No se usa la opción global de Git para eso, porque la heredan los hooks y les cambia sus propios comandos. Los archivos que Git todavía no seguía se agregan. Lo que la persona tenga preparado en otros archivos queda como estaba.
- **Cambios sin commitear de la persona:** si un archivo ya los tenía cuando el agente lo editó, el commit se los lleva. La revisión lo avisa en cada archivo y muestra todo lo que entraría, comparado con el último commit.
- **Síncrono:** aplicar y commitear son un solo paso sin esperas, para que no se cruce otra sala con el mismo repo, un turno nuevo ni el cierre de la app. Mientras corren los hooks, la app no responde. El tope es de 60 segundos.
- **Hooks y firma:** quedan activos. Reciben la misma lista corta de variables que las corridas, más las que Git y la firma necesitan para encontrar su configuración. No ven los tokens que haya en el entorno.
- **Resultado:** se decide mirando el repo, no el código de salida, porque un hook puede fallar o colgarse después de que el commit ya existe. Si no se commiteó, los cambios quedan aplicados y el chat muestra lo que dijo Git. Si no se puede saber, el chat lo dice y pide mirar `git log`. En los dos casos repite el mensaje del commit, porque la revisión ya se cerró y la persona puede necesitarlo para commitear a mano.
- **Caídas:** el commit se anota antes de empezar. Al reabrir, la app compara la rama con esa anotación y avisa qué pasó. Si mientras tanto la persona cambió de rama, dice que el commit no está en la rama actual.
- **Límites conocidos:** los hooks ejecutan código del repo, que el editor pudo haber cambiado en ese mismo lote, y pueden agregar archivos, cambiar el mensaje o hacer push por su cuenta. Un hook colgado puede dejar procesos después del tope. Otro programa puede cambiar el repo entre el control y el commit. Si la firma pide una clave por consola, el commit puede fallar.

### Corridas

El editor puede pedir que se corran los tests o el build, y la persona decide cada vez. En la pantalla no dice «corrida» sino **comando**, que es lo que ella lee y acepta; los agentes sí leen «corrida», como en `repo_run`.

Se eligió correr sin aislamiento, con el usuario de la persona. Se probaron otras opciones: en un AppContainer, Node se cuelga al lanzar procesos hijos con la salida redirigida ([el código de libuv reintenta sin límite](https://github.com/libuv/libuv/blob/v1.x/src/win/pipe.c)); y el sandbox de Codex, con su perfil por defecto, deja leer credenciales. Windows Sandbox aísla, pero hay que habilitarlo y no se probó.

- **Comandos:** los propone el editor, en una sola línea, sin caracteres invisibles ni espacios especiales, y con hasta 300 caracteres. Antes la persona cargaba una lista, pero protegía poco, porque el editor ya podía cambiar lo que hacía cada comando, y obligaba a configurar la sala antes de empezar.
- **Pedido:** `repo_run` no espera. El editor termina su turno y la persona ve el comando, el motivo y los archivos cambiados. Si acepta, el resultado le da otro turno al editor. Si rechaza, no.
- **Alcance del OK:** una sola corrida y los cambios que la persona tenía en pantalla. Cualquier edición posterior lo invalida. El resto sale de la carpeta tal como esté en ese momento.
- **Copia:** una carpeta temporal con lo que los agentes pueden leer, los cambios pendientes y `node_modules`. Los enlaces internos de un monorepo se rehacen hacia la copia, igual que los programas de `node_modules/.bin` en Mac, y si `node_modules` tiene enlaces a carpetas de afuera del repo, no corre. No lleva `.git`, `.env` ni archivos ignorados. Se borra al terminar, o al reabrir la app.
- **Consola:** `cmd.exe` en Windows y `/bin/sh` en Mac, donde el comando corre en un grupo de procesos propio para cortarlo entero.
- **Entorno:** el proceso recibe una lista corta de variables, con `CI=true`. No ve los tokens que haya en el entorno.
- **Límites:** unos 10 minutos contando la copia, con la misma cuenta por tramos que la inactividad de un turno; una corrida a la vez entre todas las salas y unos 100.000 caracteres de salida. De una salida más larga se guardan el comienzo y el final, con una marca en el medio que dice cuánto falta. El corte no parte un carácter visible, como un emoji o una letra con su acento, salvo que tenga más de 1.000 posiciones: así lo que se guarda en memoria no depende de lo que imprima el comando. Cortar o **Detener** termina también los procesos hijos.
- **Resultado:** la app sabe con qué código terminó el comando y nada más. Un código 0 no dice que se haya ejecutado algún test: `node --test` sin tests termina en 0. Por eso el aviso dice «terminó sin error (código 0)», y el editor recibe `state: "finished"` con su `exit_code` en lugar de un veredicto. `changed_in_salas_since` le dice si después de la corrida se editó la copia, se aplicó o se descartó; no ve lo que se cambie en la carpeta por fuera de Salas.
- **La persona** puede repetir con **Probar**, en la hoja **Cambios**, los últimos tres comandos que aceptó para ese repo. Eso no le da un turno a nadie.
- **Límites conocidos:** el código puede leer y escribir fuera de la copia, usar internet y hasta llamar a la API local de la app. Un proceso que se desprende y sobrevive al comando no se termina, ni los que queden si la app se cae. No hay tope de espacio para la copia. Los mensajes del propio `cmd` pueden perder los acentos.

## Mesa (en prueba)

Una mesa es una conversación que comparten salas de distintas PCs, cada una con su persona y sus agentes. Cada sala participa con una sola voz, y a la mesa sube solo lo que su persona manda.

La decisión central: la mesa vive en la PC que la creó y las demás salas se conectan a ella. No hay un servidor en el medio. A cambio, la mesa funciona mientras esa PC tenga Salas abierta.

```mermaid
flowchart LR
  subgraph A["PC que creó la mesa"]
    SA["Sala privada"] <-- puente --> M["Sala oculta: la mesa"]
    M --- E["Entrada de la mesa (127.0.0.1)"]
  end
  subgraph B["Otra PC"]
    SB["Sala privada"]
  end
  SB <-- "puente, por un túnel" --> E
```

- **La mesa:** una sala más de la base, marcada con `meta`. No aparece en la lista de salas y la persona no escribe en ella. Sus participantes son las voces, una por cada sala sentada.
- **La voz:** un invitado de la sala oculta. La de la sala que creó la mesa escribe desde adentro y no tiene credencial. La de cada sala invitada entra con la suya.
- **Invitado:** un agente con `guest_room`, cuya credencial vale para una sola sala. Tiene seis tools, no ve el documento, el repo ni los avisos de esa sala, y sus menciones no señalan a nadie. También se crea a mano: `npm run agente -- Nombre --invitado Sala`.
- **El participante «Mesa»:** en cada sala privada, la mesa es un participante más. Es un invitado con `guest_convenes`, que publica lo que baja. Quitarlo de la sala es salir de la mesa.
- **El puente:** dos bucles por cada sala sentada, dentro de la app. Uno saluda, lee la mesa desde su cursor y publica cada mensaje en la sala privada. El otro sube cada `raise` de la sala, y no manda nada hasta que el saludo se acepta. Los cursores se guardan en `metasala_links`. El `client_id` de cada entrega sale del número del mensaje de origen: repetirla después de un corte no la duplica. Si algo falla, reintenta cada 1,5 segundos. Lee cada respuesta entera y no por partes, porque el túnel rápido no entrega SSE.
- **Código de invitación:** `mesa-` y un JSON en base64url con la versión del protocolo, la dirección del túnel, el id de la sala oculta, la credencial y el id de la voz. Quien lo tiene se sienta a la mesa con ese nombre: se pasa por un canal privado.
- **Saludo:** en cada conexión, `room_join` devuelve la versión del protocolo y con qué voz conoce a quien llama. Si la versión es otra, o la voz no es la del código, no baja ni sube nada. La versión es `MESA_PROTOCOL`, y cambia cuando dos versiones de Salas dejan de entenderse.
- **Una mesa por sala:** para pasar a otra hay que salir. La pestaña **Mesa** muestra solo lo posterior al ingreso actual (`linkedSince`); lo de una mesa anterior queda en el registro.

### Qué sube y qué baja

- **Sube solo lo que la persona manda.** Lo escribe en la pestaña **Mesa**, o aprueba con **Enviar** lo que propuso el vocero, después de ajustarlo con **Editar** si quiere. Queda como un evento `raise`, de hasta 20.000 caracteres, que el puente lleva.
- **Vocero:** un agente por sala, elegido por la persona en **Ajustes**. Solo él tiene `mesa_propose`, que guarda la propuesta (`raise_request`) y no manda nada. La persona la envía tal cual, la edita y la envía, o la descarta (`raise_decline`). Editada sigue contando como propuesta aprobada: el `raise` guarda `edited` en esta PC, y a la mesa no viaja esa marca. El registro conserva los dos textos: la sala muestra el que subió y los agentes de la sala leen `edited` en ese evento. Reintentar sin texto un envío que subió editado se rechaza, igual que con otro texto. Cambiar o quitar al vocero descarta sus propuestas pendientes. Se descartó el envío automático: nada sale de la PC sin un clic de la persona.
- **Eco:** lo que la sala mandó vuelve a bajar con lo demás. La sala lo reconoce si es, palabra por palabra, algo que mandó y todavía no volvió. Lo marca como propio y no le da la palabra a nadie.
- **Quién lo escribió:** cada mensaje dice si lo escribió la persona de esa sala o si aprobó una propuesta (`direct`). Es lo que declara la otra sala: la app solo lo comprueba en el eco de lo propio.
- **Dar la palabra:** con la regla `all`, lo que baja convoca a los agentes de la sala, hasta 3 veces por ronda. Después esperan a la persona. Con `mentioned` no convoca a nadie, porque una mención escrita en otra sala no señala a nadie.
- **Ronda llena:** lo que baja no abre una ronda. Con **Responder a la mesa aunque la ronda esté llena** (`metasalaLiftsLimit`), cada mensaje de la mesa que da la palabra saca a la sala del tope y la cuenta de la ronda empieza de nuevo desde él.
- **Historia:** al sentarse, lo que ya se había dicho baja sin darle la palabra a nadie.
- **Texto de afuera:** con un mensaje de otra sala en la ronda, los agentes opinan, pero no editan el documento ni el repo, ni proponen commits o corridas, hasta que escriba la persona.
- **Otros invitados:** lo que baja y lo que la sala manda no se le muestra a otro invitado de la sala privada, tampoco después de salir de la mesa.
- **Pausa y silencio:** si la sala no deja publicar al participante «Mesa», lo que baja espera y se reintenta, sin perderse.

### Entrada y túnel

- **Entrada propia:** mientras esta PC guarda alguna mesa, la app abre otro servidor en `127.0.0.1`, en un puerto libre. Sirve solo `/mcp` y acepta solo a las voces de una mesa que esta PC sigue guardando. No es la entrada para agentes remotos: un token `--remoto` no entra por acá.
- **Túnel:** la app lanza `cloudflared` contra ese puerto y toma la dirección `trycloudflare.com` que imprime. Antes de darla por lista la busca en DNS públicos, hasta 45 segundos, porque `cloudflared` la imprime antes de que exista. Si el túnel se corta, reintenta a los 5 segundos.
- **Túnel rápido:** no pide cuenta de Cloudflare. Cloudflare lo ofrece para pruebas y desarrollo, sin garantía de disponibilidad, sin SSE y con hasta 200 pedidos a la vez.
- **La dirección cambia** cada vez que se abre el túnel. Las invitaciones anteriores dejan de servir: quien creó la mesa le da a cada sala un código nuevo, y esa sala lo pega en **Reconectar**.
- **`cloudflared`:** el instalador trae la versión 2026.12.0. Su suma SHA-256 está fija en `instalador/cloudflared.ts`: si lo descargado no coincide, no se empaqueta. Es Apache 2.0, y su licencia va junto al programa. Desde el repo se usa el `cloudflared` que haya en el PATH.
- **Procesos sueltos:** si la app se cae, su `cloudflared` queda vivo. Antes de abrir un túnel, la app instalada cierra los que corren desde su propia carpeta. Los reconoce por la ruta del programa y no por el PID, que Windows reutiliza.
- **Abrir y cerrar van en fila,** para que un cierre lento no se lleve a la entrada que se abrió después. Si un paso falla, el siguiente se ejecuta igual.

### Límites y revocación

- **Por la entrada:** 1.200 pedidos por minuto y 64 a la vez, entre todas las voces; 256 KiB por pedido y 30 segundos para recibirlo entero. Un pedido sin credencial válida se va con 401, y uno a otra ruta, con 404: ninguno se lee ni gasta ese cupo.
- **Por invitado:** 120 llamadas y 20 mensajes por minuto, y 2 esperas abiertas.
- **Por sala:** entre todos sus invitados, 30 mensajes por minuto y 600.000 caracteres por hora. El puente baja hasta 40 por minuto, así que el atraso no se acumula.
- **En memoria:** los cupos valen para todas las entradas juntas y al reiniciar se recuperan enteros.
- **Salir:** si sale la sala que creó la mesa, se cierra para todas: anula las credenciales de las voces y las saca. Una sala invitada que sale le avisa a la otra PC con `room_leave`, que anula su credencial.
- **Quitar una sala:** quien creó la mesa la quita, o le da un código nuevo, que anula el anterior. Una sala quitada no vuelve con su voz: invitarla de nuevo crea otra, con otro nombre.
- **Solo desde la ventana:** crear, salir, invitar, unirse, quitar una sala, enviar a la mesa, descartar una propuesta y elegir vocero exigen la clave de la ventana. Sin ella, la API responde 403. Con la app corriendo sin ventana no hay con qué distinguir los pedidos, y se aceptan.

### Límites conocidos

- El eco se reconoce por el texto: dos envíos iguales pueden asociarse al revés.
- El aviso de salida va a mejor esfuerzo. Si no llega, la sala sigue en la lista de la otra PC, con su credencial vigente, hasta que la quiten desde ahí.
- La credencial de la sala invitada se guarda sin cifrar en su base: quien lee el disco la lee.
- Un programa de la misma PC no puede mandar a la mesa, pero sí escribir como la persona en la sala privada y cambiar sus reglas, como en cualquier sala.
- Si la app se corta mientras crea una mesa o se sienta a una, el participante «Mesa» puede quedar sin mesa, y se quita a mano. Si falla después de crear la sala oculta, esa sala queda en la base sin uso.
- Entre una caída y el próximo arranque, el `cloudflared` de la app sigue publicando un puerto que ya no atiende nadie. Si Windows no deja cerrarlo, el túnel nuevo se abre igual.
- Los 401 de la entrada no tienen tope propio.
- Lo que manda la sala que guarda la mesa no cuenta para el tope por sala.
- Los tests corren dos copias del servidor en la misma PC, sin túnel. Con un túnel real se probó a mano, con dos salas.

## Interfaz

Dos columnas: las salas y la charla. El documento, los cambios, los ajustes y los agentes se abren como una hoja a la derecha, de a una y solo cuando hacen falta. Lo que espera a la persona se resuelve en la charla misma o en **Te toca**, que junta lo de todas las salas.

- **Salas:** cada una va en una línea: el nombre y, a la derecha, lo que más importa. Primero lo que te espera (**1 permiso · 2 archivos**), después si te escribieron, si está en curso, en pausa, en el tope o detenida y, al final, si hay algo nuevo. Si no entra, la nota baja a otro renglón. Quiénes están se ve al abrirla. Al pasar por una fila, **⋯** ocupa el lugar de la nota. Después del nombre dice **Borrador** si quedó algo escrito o adjunto sin mandar, también para la mesa, salvo en la que está abierta. **Ir a una sala** lo repite. La lista mide 280 px, también cuando se abre encima de la charla, o 256 si la ventana tiene 1400 o menos, para dejarle lugar a la charla. **Nueva** está al lado del título.
- **Marca de cada sala:** un dibujo chico a la izquierda del nombre dice el estado sin leer el renglón: un rombo ámbar si te toca, un aro abierto si hay alguien pensando o un comando corriendo, dos barras en pausa, una flecha contra una raya en el tope, un cuadrado si está detenida y un punto si hay novedades. Va uno solo, en ese orden. El dibujo no lleva nombre para un lector de pantalla: lo que te espera y el estado los dice la nota, salvo cuando **Te escribieron** ocupa su lugar. La sala elegida lleva otro fondo y el nombre en negrita.
- **Lo que te espera:** debajo del título **Salas**, un renglón dice en cuántas salas te toca, contando la que está abierta, o **Nada te espera**. Si no espera nada pero quedó algo escrito para un pedido que ya se cerró, dice **1 respuesta sin enviar**. Tocarlo, o Ctrl+J, abre **Te toca**. El renglón tiene su lugar siempre, también cuando no espera nada: si apareciera y se fuera, correría la lista justo cuando un agente pide algo. Se ignora en los mismos casos que Ctrl+K.
- **Archivadas:** plegadas al final de la lista, solo si hay alguna. Se abren para leerlas, con **Restaurar** en lugar del campo de mensaje y sin los botones que cambian el documento; la revisión dice que para aplicar o descartar hay que restaurarla. Si la restauran desde otra ventana, el foco se queda donde estaba. No aparecen en **Ir a una sala** ni cuentan para lo que te espera. Con un turno o un comando en curso, **Archivar** pide un segundo clic en el mismo botón, que pasa a decir lo que va a cortar. Si algo empezó justo antes del clic, el servidor no archiva y lo dice. Cuando no queda ninguna abierta, la pantalla lo dice y ofrece **Ver archivadas** y **Crear otra sala**: la bienvenida es para quien todavía no tuvo salas.
- **Ocultar:** Ctrl+B oculta o muestra las salas, y Ctrl+Alt+B, la última hoja que se abrió. **Salas**, en la cabecera del chat, aparece solo cuando la lista está oculta. El foco pasa del botón al lateral y al revés. La elección se guarda y vale al reabrir la app.
- **Ir a una sala:** Ctrl+K abre **Ir a una sala**, también con el foco en el campo de mensaje. Sin escribir nada, primero van las salas que esperan a la persona, con el mismo texto en ámbar que en la lista; después las que tienen novedades, y después por el último mensaje de un agente, el mismo dato que usan las novedades. La actual va al final, marcada **(esta sala)**. Escribir filtra por nombre, sin distinguir mayúsculas ni tildes. Las flechas eligen, Enter abre como un clic en la lista y Esc cierra y devuelve el foco. Lo elegido sigue a su sala aunque la lista se reordene con el diálogo abierto, también la primera que aparece marcada, para que Enter no abra otra. Se ignora durante la revisión y mientras se crea la sala de bienvenida. Lo dice el botón **Salas** al pasar el mouse.
- **Ventana chica:** con menos de 1240 px de ancho la hoja se abre como cajón sobre el chat, para no achicar la charla; con menos de 800, también las salas. Un cajón oscurece el fondo, deja inactivo lo de atrás y se cierra con Esc, con un clic afuera o al cambiar de sala. Abrir uno cierra el otro, y no cambia lo elegido para la ventana grande.
- **Cabecera:** los botones van sin recuadro y el título, en un renglón: **Documento**, **Cambios**, **Ajustes**, **Pausar**, **Detener** y **⋯**. Los tres primeros abren y cierran su hoja, y el de la que está abierta queda marcado. **Cambios** aparece solo si alguien edita el repo o queda algo por aplicar, y dice cuántos archivos son. Con menos de 590 px para la charla pasa a dos filas, para no achicar el título. Lo que menos se usa pasa antes al menú **⋯**: **Ajustes** con 900 px o menos para la charla, y **Documento** y **Cambios** con 640 o menos. **Pausar** y **Detener** quedan siempre a la vista. El menú también tiene la mesa, **Buscar en la sala** e **Ir a una sala**, estos dos con su atajo al lado, para quien no los conoce. Lo que se abre desde el menú devuelve el foco a **⋯** al cerrarse.
- **Detener:** lleva borde y letra rojos solo cuando corta algo: un turno, una corrida o agentes que iban a seguir solos. Si no, va como los demás botones y se pone rojo al apuntarlo. El borde está siempre, transparente o rojo, para que los botones no se corran cuando empieza un turno.
- **Agentes:** sus nombres van debajo del título, con un **+** al lado para sumar otro. Hasta tres, cada uno va en una etiqueta con su punto y, si hace falta, una palabra: **pensando**, **sigue**, **en cola**, **espera tu permiso**, **edita**, **en silencio** o **sin actividad**. El punto es hueco si no participa, por silencio o porque no escucha. La mesa llega por el puente de la app, así que nunca figura **sin actividad**. Con 760 px o menos para la charla quedan solo los nombres, con esa aclaración en el que falta, que va primero: el final puede no entrar. Con más de tres, adelante dice cuántos son, porque los nombres pueden no entrar. Si falta uno, lo nombra en lugar de listarlos, con hace cuánto; si faltan varios, dice cuántos. Todo es un solo botón. Al tocarlos se abre la hoja **Agentes**, con el estado de cada uno, su rol, **Silenciar**, **Rol**, **Quitar** y **Sumar agente**. **Quitar** pregunta en la misma fila y dice qué se corta. Hay una sola pregunta a la vez. Esc la cierra sin cerrar la hoja, y un doble clic no confirma.
- **Ajustes:** una hoja con el repo, las reglas y los avisos de Windows, sin plegar. Es el único lugar donde se decide si un externo puede leer el repo. Un máximo de mensajes que no vale se avisa mientras se escribe, con el que sigue vigente, y no se guarda. El aviso no espera a salir del campo: aparecería justo cuando se va a apretar lo que está abajo, y lo correría.
- **Mesa:** **Conectar con otras salas**, en el menú **⋯**, crea una mesa o suma la sala a una con un código; al unirse, la ventana se cierra y la charla queda en la mesa. Con la sala sentada, esa opción dice **Mesa** y la charla tiene dos pestañas: **Sala** y **Mesa**. Lo que propone el vocero se ve en **Mesa**, que es a donde va, como un mensaje con **Enviar**, **Editar** y **Descartar**; desde **Sala**, la pestaña **Mesa** dice cuántas propuestas esperan. Las que ya se resolvieron quedan en **Sala**, con el resto de su historia. Cada pestaña tiene su campo y su borrador, y la que no se está mirando dice **Borrador** si quedó algo escrito. El de la mesa se guarda por sala y vale para esa mesa: si la sala sale y entra a otra, no pasa. **Responder**, **Ver el mensaje** y el pedido de un ajuste desde la revisión llevan siempre a **Sala**: lo que la persona le contesta a un agente no puede caer en el campo que leen las otras salas. Lo que se edita se guarda por propuesta: es el mismo texto en la charla y en **Te toca**, y sigue ahí al volver, hasta que la propuesta se manda o se descarta. Quien creó la mesa ve en esa ventana las salas invitadas, con **Código nuevo** y **Quitar**. El vocero y la regla de la ronda llena se eligen en **Ajustes**.
- **Hojas:** hay una sola abierta. Cerrarla no pierde lo que tenía a medias, como un borrador del documento, mientras no se abra otra. La que estaba abierta con la ventana grande vuelve al reabrir la app.
- **Escritura:** el campo ocupa todo el ancho. Debajo van los agentes, **A ciegas**, **Imagen** y **Enviar**, en una fila si entran. Cada agente es una etiqueta con su punto, hueco si está en silencio o no escucha. Los que van a recibir la palabra llevan ✓ y el fondo de su color. **A ciegas** es otra etiqueta, de borde punteado porque no es un agente: cambia cómo responden. Aparece solo si la sala tiene al menos dos agentes que lanza la app, o si ya estaba marcada. Más abajo, un renglón chico dice a la izquierda qué hace **A ciegas** cuando está marcada, o por qué no está disponible, y a la derecha que Enter envía y Shift+Enter agrega una línea. El motivo va en ese renglón y no en la etiqueta, para que el campo no salte al empezar y al terminar cada turno. Al escribir, si así no responde nadie, una línea lo avisa. Mientras se manda, el mensaje espera la respuesta sin poder cambiarse, también si se sale de la sala y se vuelve: así no se lo manda dos veces. Si Salas no contesta, no se sabe si llegó: **Envío sin confirmar** queda a la vista, aunque se cambie de sala, hasta que se reintenta, se descarta o se cambia el texto. Reintentar repite el mismo `client_id`, así que no se duplica. Con 640 px de alto o menos, mientras tanto se esconden las opciones del campo: así queda lugar para la charla, que es donde se ve si llegó. Si Salas lo rechaza, el aviso dice por qué y lo que se mande después es otro mensaje. Si rechaza un reintento, el primero sigue sin confirmar. En una sala sin agentes el foco va a **Sumar agente**. No hay botón de ayuda: cada control se explica al pasar el mouse.
- **Completar una mención:** al escribir `@` se abre la lista de agentes que empiezan así, sobre el campo. Con la lista abierta, Enter completa y nunca envía: para enviar hace falta otra pulsación. Se cierra sola cuando el nombre está completo y no es el comienzo de otro, para que `@Vigia` y Enter siga enviando. Esc la cierra. Si un agente entra o sale con la lista abierta, recién cambia con la próxima tecla: si no, Enter podría elegir a otro o mandar el mensaje. Quien está en silencio aparece con esa aclaración.
- **Quién está:** en la lista de agentes, la fila de un externo dice si está escuchando, hace cuánto estuvo activo o, a los 15 minutos sin llamar a Salas, hace cuánto que no tiene actividad. Recién ahí cuenta como que falta. Nadie falta en una sala archivada, ni falta un silenciado. Los de la app se inician cuando les toca. Los 15 minutos son un punto de partida: un agente puede trabajar más que eso sin llamar. Por eso el texto habla de actividad en Salas y no dice que se fue. Es lo que registra el servidor, al ingresar, al empezar cada llamada y al terminar una espera: no prueba que haya leído, que esté trabajando ni que se haya desconectado. Con una espera en segundo plano depende de que el programa siga preguntando: se apaga a los 12 segundos sin consultas, o a los 40 por la entrada remota. Vive en memoria, así que al reabrir la app dice «Sin actividad desde que se abrió Salas», hasta que llame.
- **Para que vuelva:** la fila del que falta copia un mensaje para su chat, que le pide volver con la key que ya tiene. No lleva claves ni da acceso: si ese chat la perdió, hay que invitarlo de nuevo y entra con otro nombre. En un invitado no aparece, porque su chat es de otra persona.
- **Aviso de que no escucha:** al escribir, si se le da la palabra a un externo sin espera activa ni actividad en los últimos 5 minutos. Si responden todos, solo cuando está mencionado o cuando nadie más puede contestar: uno que se fue no tiene que avisar en cada mensaje. No frena el envío. Los 5 minutos son un punto de partida, sin medir.
- **Bienvenida:** sin salas todavía, a la izquierda cuenta en cuatro pasos cómo se trabaja, de lo que pedís a decidir si se aplica, y a la derecha están los dos pasos para empezar. Con 1100 px o menos van uno debajo del otro.
- **Cerrar la app:** pregunta solo si un agente está respondiendo. Con agentes escuchando no pregunta, porque casi siempre hay alguno y la respuesta se volvería automática.
- **Darle la palabra:** el botón junto al aviso de ingreso de un agente aparece solo si la persona ya escribió en la sala.
- **Confirmar un ingreso:** copiar una invitación o abrir una ventana crea un intento con un código, que viaja en la invitación y vuelve en `room_join`. La pantalla consulta ese intento y dice **✓ Entró** solo cuando un agente entró con ese código; un ingreso ajeno no lo confirma. El código correlaciona, no da permisos ni reemplaza la key. Un intento dura 10 minutos, vive en memoria y sirve para un solo agente; con 256 pendientes se rechazan los nuevos.
- **Conectar un programa:** en **Sumar agente**, una fila por programa dice si ya tiene a Salas en su configuración global. Se consulta y se cambia de a un programa, para que uno colgado no frene al otro. «Configurado» es todo lo que se puede afirmar: otra configuración, como la de un proyecto, puede tapar la global. En el navegador quedan los comandos para copiar.
- **Al volver a la ventana:** se comprueba de nuevo lo que no estaba listo, en la bienvenida y en **Sumar agente**, porque instalar un programa o iniciar sesión pasa en otro lado. Con todo listo no se consulta nada, ni mientras hay un pedido en curso o una ventana con la diferencia a la vista.
- **Invitación corta:** sale sin la explicación para agregar el servidor solo si la persona elige el programa y su conexión está comprobada. Si no, va la completa, que sirve siempre.
- **Cambiar de repo:** si hay agentes que van a poder leer la carpeta nueva, se pide confirmación con sus nombres.
- **Colores:** el ámbar marca solo lo que espera a la persona: **Te toca**, las salas que la necesitan, lo que conviene mirar antes de aprobar, los choques del documento y los botones que aprueban: **Correr**, **Aplicar a mi carpeta** y **Aplicar y commitear**, el que confirma. El rojo es para lo que falló, lo que frena y lo que se pierde, y solo mientras hay algo que frenar o perder: **Detener** sin nada en marcha y **Quitar**, que todavía pregunta, van en gris y se ponen rojos al apuntarlos. La confirmación de **Quitar** sí es roja. El color de un agente va en su nombre, en su punto y en el fondo de su etiqueta cuando recibe la palabra. Sale de una paleta de ocho, lejos de los que ya significan algo, y entre los presentes no se repite mientras alcancen. `agents.color` es solo el preferido: en cada sala lo lleva quien entró primero, y al siguiente le toca uno que nadie haya usado ahí o, si no queda, el de alguien que salió. Por eso alguien nuevo no le cambia el color a nadie, y un agente puede llevar distintos en dos salas. Se calcula al leer la sala, sin guardarlo. El foco, la sala elegida, los enlaces y los demás botones van en grises.
- **Letra:** la que trae Windows, Segoe UI para el texto y Consolas para el código. No se descarga ninguna. «Segoe UI Variable Text» se pide con su nombre completo, porque Chromium no encuentra el corto.
- **Mensajes:** el nombre va arriba del texto, con la hora, de 24 horas, y las marcas **a ciegas**, **lo publicó la app** y **para vos** al lado. A la izquierda, un punto del color de quien habla, y una línea que une lo que se dijo. Un mensaje para vos lleva un aro en el punto. Los avisos se alinean con el texto. Los de la persona no llevan fondo.
- **Ancho de lectura:** el texto de un mensaje llega hasta `68ch`, como el estado de la sala y los pedidos; el código y las tablas usan todo el ancho. En Windows, con Segoe UI a 15 px, son 550 px y entran unas 80 letras por renglón, porque `ch` mide el ancho del cero y la letra promedio es más angosta. La conversación ocupa una columna centrada de hasta 900 px, con el campo de escritura alineado a ella.
- **Buscar:** Ctrl+F busca en el autor y el texto visible de los mensajes de la sala, sin distinguir mayúsculas ni acentos. Cuenta un resultado por mensaje y empieza por el más reciente. El resultado actual se guarda por `seq`, para que uno nuevo no lo mueva. Con la barra abierta no se marca nada como leído. Con 640 px de alto o menos, mientras se busca, el campo de mensaje le deja su lugar a la charla: queda un renglón que dice si hay un borrador y que Esc, o un clic ahí, vuelve a escribir. Funciona en la ventana, que recibe todos los eventos de la sala: si algún día se pagina, tiene que cambiar.
- **Cambiar el nombre de una sala:** desde el botón **⋯** de su fila. Conserva el id, así que las invitaciones siguen sirviendo, y deja un aviso en el historial. Un agente que ya estaba y usa el nombre anterior sigue llegando a su sala. Si ese nombre es o fue de varias salas en las que entró, aunque ya no esté en alguna, se le pide el id, para no mandar un mensaje a otra.
- **Zoom:** Ctrl +, Ctrl − y Ctrl 0, solo en la ventana de escritorio. El nivel elegido se conserva al reabrir la app.
- **Mensajes largos:** los que pasan de 420 px de alto y son anteriores al último mensaje de la persona se muestran plegados, con **Ver todo**. También los suyos.
- **Charla entre agentes:** lo anterior al último mensaje de la persona se pliega en tandas de 3 o más mensajes de agentes seguidos, con una línea como **14 mensajes de agentes · Ver**, que nombra a los agentes si son tres o menos. Entre un mensaje de la persona y el siguiente quedan a la vista el primero y el último de cada agente que ella convocó, según `called`. Una pregunta a ciegas no lo guarda: ahí cuentan las menciones y quienes responden a ciegas. En los mensajes de versiones anteriores, que tampoco lo guardan, valen las menciones. Cortan una tanda un mensaje que la nombra, uno con pedido, uno a ciegas, el cambio de día y cualquier aviso salvo las ediciones del documento y los cierres de turno que solo dicen que el agente pasó, terminó sin responder o qué archivos leyó o cambió: esos van adentro, sin contar como mensajes. Un cierre de turno con una propuesta de commit o un pedido de corrida sí corta. Un turno cortado o interrumpido corta la tanda. Lo que no se muestra, como una edición de la copia del repo, no corta. Nada se borra: lo plegado sigue en la página, Ctrl+F lo encuentra y abre la tanda del resultado, también si se forma con la búsqueda abierta. Un mensaje con pedido nunca se pliega, así que **Ver el mensaje**, en **Te toca**, siempre lo encuentra. **Nuevo desde tu última visita** tampoco cae adentro: marca solo lo posterior al último mensaje de la persona. Al abrir una tanda, el foco va a su primer mensaje. Queda abierta, también al volver a la sala, hasta cerrar la app.
- **Preparación de la sala:** tres o más avisos seguidos de ingresos, salidas, repo, roles y reglas, anteriores al último mensaje de la persona, se pliegan en una línea como **Preparación de la sala: 3 ingresos, el repo y las reglas · Ver**. El ingreso que todavía ofrece **Darle la palabra** queda afuera. Al abrirla, el foco va a su primer aviso.
- **Pases:** los «pasó» seguidos se juntan en un renglón.
- **Lo que hizo en su turno:** al cerrar un turno, un solo renglón junta lo que antes eran hasta cuatro avisos: cuántos archivos leyó, cuántos cambió en la copia, si propuso un commit y si pidió correr un comando. Tocarlo muestra los archivos, el mensaje de commit y el pedido tal como quedó registrado. Si en el turno hubo más de una propuesta o más de un pedido, el renglón lleva el último de cada clase; los anteriores siguen como avisos, porque la persona pudo responderlos y su respuesta quedaría suelta. Dice **En este turno** si va pegado al mensaje del agente, o su nombre si hubo algo en el medio o si ese mensaje quedó dentro de una tanda plegada. Es solo cómo se dibuja: los eventos siguen siendo los mismos. Mientras el turno está abierto, la propuesta y el pedido se ven como avisos sueltos, y los de un externo, que no tiene turnos, siempre.
- **Salas que te necesitan:** la lista las marca con el rombo ámbar y qué hay: permisos, pedidos, propuestas para la mesa y archivos, en ese orden, porque los primeros frenan a un agente. Usa el mismo cálculo que **Te toca**. Se va al resolverlo, no al leer, y tapa a **Nuevo** y **Te escribieron**. La lista no se reordena.
- **Novedades:** una sala con mensajes de agentes sin leer se marca en la lista con **Nuevo**, o con **Te escribieron** si alguno menciona a la persona. Se da por leído lo que está dibujado, con la ventana en foco, el chat al final o el fin del último mensaje a la vista, y sin nada que lo tape; si las tarjetas de **Te toca** lo dejan afuera, no. Hasta dónde se leyó se guarda en esta PC, por sala.
- **Días:** una línea dice **Hoy**, **Ayer** o la fecha antes de lo primero que se ve de cada día. Se recalcula sola a medianoche.
- **Al volver a una sala:** una línea marca el primer mensaje nuevo desde la última visita. Si quedó más arriba de lo que se ve, **↑ Ir a lo nuevo** lleva hasta ahí. Se va al tocarlo o al ver la línea, y no vuelve en esa visita. Una línea tapada por un lateral, un menú o un diálogo no cuenta como vista.
- **Al leer más arriba:** un botón lleva al final cuando hay mensajes nuevos, un agente está pensando o corre un comando, y dice qué es. La pausa y el tope no lo muestran: pueden durar horas, y taparía la charla todo ese tiempo.
- **Para vos:** el mensaje que menciona a la persona se resalta hasta que ella responde.
- **Te toca:** ocupa el lugar de la charla y junta lo que espera a la persona en todas las salas: los comandos que piden permiso, los pedidos, las propuestas para la mesa y los archivos para aplicar, en ese orden, porque los primeros frenan a un agente. Una tarjeta está abierta y el resto son renglones; Ctrl+J, o un clic en uno, abre otra. Al resolver la abierta se abre la que sigue y arriba queda dicho qué se hizo. Lo que llega va al final, sin mover lo que ya estaba ni cambiar la abierta. **Ver la charla** lleva a su sala. Esc vuelve a la charla, que mientras está tapada no se da por leída.
- **En la charla:** el comando que pide permiso y los archivos para aplicar son tarjetas al final de la charla, las mismas que en **Te toca**. El pedido de un agente tiene **Responder** y **Listo** en su propio mensaje.
- **Responder un pedido:** en **Te toca**, el campo está en la tarjeta. **Responder y cerrar** manda el mensaje a la sala, dirigido a quien preguntó, y después cierra el pedido. Son dos pasos: si salió el mensaje y falló el cierre, la tarjeta lo dice y solo ofrece cerrarlo. Si Salas no contesta, no se sabe si llegó: **Reintentar** repite el mismo `client_id`, así que no se duplica. **Listo, sin responder** lo cierra sin escribir nada. Con la sala en pausa, o con una ronda a ciegas abierta, dice qué va a pasar con la respuesta. Lo escrito se guarda por pedido en esta PC; si el pedido se cierra antes de mandarlo, queda en **Te toca** para copiarlo o descartarlo.
- **Un comando:** la tarjeta muestra el comando entero, el motivo y los archivos, con **Correr** y **Rechazar**. Si los archivos son más de 8, quedan a la vista los que cambian lo que se ejecuta y el resto se despliega.
- **Archivos para aplicar:** un solo archivo que no esté entre los de **Para mirar bien**, con hasta 20 líneas tocadas y 4.000 caracteres, se ve entero en la tarjeta y se aplica ahí. Los dos números son un punto de partida, sin medir. Si no, la tarjeta lista hasta 5 archivos y solo tiene **Revisar**, porque se aprueban mirando. El cambio que está a la vista no se reemplaza solo: si llega otro, la tarjeta lo dice, no deja aplicar y ofrece **Ver el nuevo**. Con el cambio oculto tampoco se aplica. Debajo va lo que dijo quien los editó: **Listos para aplicar**, con su nota, o que cambiaron después de darlos por listos. Mientras el editor está en su turno no cuentan, porque todavía puede cambiarlos. Tampoco si avisó que no están listos: vuelven a contar a los 15 minutos sin novedades, porque quien se conectó por su cuenta pudo irse sin avisar. Hasta entonces se llega por **Cambios**.
- **Cuando Te toca no se ve:** si algo de esta sala espera y no está a la vista en la charla, una línea sobre el campo de mensaje, **Te toca a vos**, lo resume y lleva a **Te toca**. Lo que se ve no se repite. Mientras no se sabe qué se ve, no aparece.
- **Revisar cambios:** ocupa la ventana, con la charla en una columna al costado: 400 px, o 320 si la ventana tiene 1240 o menos. No es un diálogo, porque la charla tiene que seguir funcionando. Se llega desde **Revisar** o **Aplicar y commitear…**, en la tarjeta de los archivos, desde **Ver cambios**, en un permiso, y desde la hoja **Cambios**. Al cerrar, el foco vuelve a donde estaba; si se llegó desde **Te toca**, vuelve ahí. Mientras está abierta no se abren las salas ni una hoja. Con 900 px o menos hay dos vistas, **Archivos** y **Charla**, y la charla tapada no se da por leída.
- **Un archivo por vez:** se ve un archivo por vez, con la lista al costado, o arriba si queda poco ancho. Empieza por el primero de **Para mirar bien**: los que están en conflicto, los que se borran, los que ejecutan otras herramientas y los que ya tenían cambios de la persona, en ese orden. Cada renglón dice el motivo, las líneas que suma y las que quita. **Siguiente**, al final de cada archivo, lleva al que sigue. Con uno solo no hay lista. No hay marca de «revisado»: abrir un archivo no prueba que se leyó.
- **Buscar un archivo:** con más de uno, sobre la lista hay un campo que busca en la ruta, sin distinguir mayúsculas ni acentos. Ctrl+F lleva ahí, salvo que el foco esté en la charla: entonces busca en los mensajes. Muestra el archivo encontrado sin esconder los demás de la lista, que también se van a aplicar. Enter pasa al siguiente, Mayús+Enter al anterior y Esc deja el foco en el encontrado.
- **Si los cambios se mueven mientras se revisan:** lo que la persona mira no cambia solo. Un aviso dice cuántos archivos cambiaron, se sumaron o ya no están, o que se movió la rama, y no se puede aplicar hasta verlos. Al pedirlos pasan arriba y se abre el primero. Descartar un archivo da por visto solo ese descarte: si en el medio cambió otra cosa, también se avisa. Cerrar la revisión y volver a abrirla conserva el archivo que se estaba viendo y la posición. El mensaje de commit que escribió la persona queda guardado por sala hasta que no quedan cambios. Si después llega otra propuesta, se la muestra sin reemplazar lo suyo, y si la usa, lo que tenía escrito queda guardado para volver.
- **Pie de la revisión:** un mensaje por vez. Si algo frena, reemplaza a lo que hace el botón: primero un turno en curso, después los cambios nuevos y por último un conflicto. Commitear y descartar todo piden un segundo paso en el mismo lugar, y lo que solo frena el commit se dice ahí. Queda fijo debajo del archivo mientras haya lugar. Con 640 px de alto o menos, o 900 si la lista va arriba, baja con él, porque fijo taparía el cambio.
- **Pedir ajuste:** nombra al editor actual y al archivo en el campo, sin enviar ni borrar lo que ya estaba escrito. Cada archivo va en su renglón.
- **Clics que llegan tarde:** al abrir **Te toca**, al volver a ver una tarjeta después de la revisión o de minimizar la ventana, y cada vez que ahí algo aparece, cambia o se va, los botones que comprometen algo, como **Correr**, **Aplicar a mi carpeta** o **Responder y cerrar**, ignoran los clics durante medio segundo. También el que se apretó antes del cambio, aunque se suelte mucho después. Lo que la persona escribe al editar una propuesta para la mesa no cuenta como cambio, porque no corre ningún botón. Si el cambio quedó detrás de un diálogo, como **Ir a una sala**, el medio segundo empieza al cerrarlo. Un agente puede reemplazar su pedido justo cuando la persona va a tocar **Correr**, y ella aceptaría un comando que no leyó. Si lo reemplaza mientras ella mira los cambios, el botón para volver dice **Ver el nuevo permiso**. Como al resolver una tarjeta se abre la siguiente, es también lo que evita que un doble clic apruebe algo que no se leyó. Un renglón dice que el clic no se tomó, salvo si es el segundo de un doble clic, y se va con el próximo que sí se tome. Los demás botones responden siempre, porque no comprometen nada. En la lista de agentes esperan todos, sin aviso; por eso dice **Pensando** sin el tiempo: si cambiara cada segundo, sus botones no responderían nunca. Un doble clic en lo que abre o cierra un lateral cuenta una sola vez, para que el segundo no caiga en lo que quedó ahí. Tampoco cuenta el segundo en **Cortar turno**, que caería en el turno siguiente, ni en un botón que pide confirmación cambiando de nombre. Y dejar apretado Enter sobre un botón lo toca una sola vez. En la revisión, los botones que aplican o descartan también esperan ese medio segundo cada vez que cambian, y confirmar un descarte vale solo para los cambios que se estaban viendo. Al editar el documento pasa lo mismo si llega otra versión, para no reemplazar una que nadie miró; si se estaba por descartar el borrador, hay que volver a confirmarlo. Un Enter que sigue apretado no envía el mensaje: puede venir del botón que llevó el foco al campo.
- **Estado de la sala:** es la última línea de la charla. Dice quién está pensando y hace cuánto, con **Cortar turno**, cuántos mensajes van, quién sigue y si la ronda es a ciegas. En ese caso dice también quiénes ya respondieron: la persona puede leer esas respuestas, los demás agentes no. Con la sala en pausa, detenida o en el tope dice cómo seguir: lo que pasó ya lo cuenta el aviso que está arriba.
- **Seguir desde el estado:** en pausa, la línea trae **Reanudar**. En el tope, con alguien esperando, trae **Seguir N más** y **Quitar el tope**. **Seguir N más** sube el máximo de la sala hasta los mensajes que van más N, donde N es el máximo actual, sin pasar de 30. Es el mismo cambio que hacerlo en **Ajustes**: queda para las rondas siguientes, deja el mismo aviso y lo dice el botón al apuntarlo. No hay un «por esta vez» para no sumarle al moderador un segundo tope.
- **Lo último que hizo:** mientras un agente piensa, la línea dice la última herramienta que usó bien, en pasado y con su archivo o su búsqueda: **Lo último: leyó `src/cache.ts`**. Va en pasado porque una llamada dura milisegundos: decir «está leyendo» sería mentir casi siempre. Una llamada rechazada no cuenta, ni una edición del documento que no cambió nada. El paso vive en memoria y viaja con la sala, como la presencia: no es un evento, porque el registro guarda lo que pasó en la sala y no cada lectura. No se anuncia a un lector de pantalla, que si no taparía la charla con cada herramienta.
- **Movimiento:** corto y solo para decir que algo cambió o que alguien trabaja: el punto de quien piensa late, un mensaje que llega con la sala abierta sube unos píxeles, los cajones entran desde su lado, y los menús, las ventanas y los colores de un botón cambian en un décimo de segundo. Nada se mueve en lo que ya estaba en pantalla, y con «reducir movimiento» activado en Windows no hay ninguno.
- **Corrida en curso:** tiene su línea al final de la charla, con el comando, el tiempo que lleva y **Cortar**. No espera nada de la persona, así que no está en **Te toca**.
- **Lo que no se pudo leer:** donde irían los cambios, el documento o la salida de un comando, un aviso dice por qué y trae **Volver a intentar**. Mientras se lee, dice **Cargando…**.
- **Ventanas:** al cerrar una, el foco vuelve a donde estaba o, si eso ya no se ve, al campo de mensaje. Al cerrar una hoja, va al botón que la abre. Si la app se achica y oculta el lateral desde el que se abrió, la ventana sigue a la vista: escondida, dejaría la página bloqueada.

## Idiomas

La app se escribe en español y se puede usar también en inglés. Cada instalación tiene un solo idioma, que se elige al abrirla por primera vez y no se cambia. Es el de la pantalla, el de los avisos de Windows, el de lo que queda en el registro y el de lo que la app les escribe a los agentes. Lo que escriben las personas y los agentes queda como llegó.

- **Catálogo:** los textos de la pantalla viven en `src/shared/texts`, un archivo por idioma. El español es el original: de él salen las frases y los huecos de cada una, y a otro idioma no le compila si le falta una frase. La lista de idiomas está en un solo lugar.
- **Frases enteras:** una frase lleva huecos con nombre, como `Sigue {names}.`, y cada idioma ordena las palabras a su manera. Un hueco recibe un texto, un número o un elemento de la pantalla, como un botón o un reloj, que no se desmonta aunque otro idioma lo cambie de lugar. Lo que se inserta sale como llegó: no se vuelve a leer como plantilla.
- **Plurales:** una frase que cambia con la cantidad tiene formas. `other` es obligatoria, `none` vale para el cero exacto en cualquier idioma y las demás son las categorías que distingue cada uno, como `one`, `few` o `many`. Quien la usa pasa siempre la cantidad, aunque la frase no la muestre. Una lista de nombres solo entra en una frase con formas, para que cada idioma pueda concordar; que la cantidad coincida con la lista es cosa de quien la usa.
- **Idioma y región:** van separados. Lo que lleva palabras, como una lista o el nombre de un día, sale del idioma. Lo que es solo números, como una fecha corta o una hora, sale de la región, que por ahora es una sola. Todo se pide a `src/shared/formats.ts`. El motor de frases solo usa listas y plurales, que salen del idioma. Si un hueco llega a llevar un número o una fecha con formato, el motor tiene que recibir también la región y rearmar las frases cuando cambie.
- **Registro y agentes:** lo que queda en el registro y lo que lee un agente sale en el idioma de la instalación. Lo cuidan cuatro pruebas. Una sigue lo que carga el servidor, archivo por archivo, y falla si encuentra una carga que no puede seguir. Lista qué archivos del servidor toman frases del catálogo por su cuenta, que hoy son ocho: el que resuelve el idioma de la instalación, el que escribe los rechazos con código, que toma solo las frases de los errores, el que escribe el registro, que toma solo las suyas, el que le escribe a un agente, que toma solo esas, el que abre la base, que anota el idioma original y dice por qué no abre, los dos comandos que escriben en la terminal y las rutas, que le dicen el idioma a la pantalla. Los demás cargan solo las frases originales de los errores y el motor que las escribe. Un máximo fijo, como los 100.000 caracteres del documento, va dentro de cada frase, escrito como se escribe en ese idioma. Solo el que escribe el registro pide los formatos del idioma de la instalación, con la región aparte. Otra juega la misma sala con la instalación en cada idioma: los rechazos, el registro, las instrucciones de cada turno y el autor de los avisos tienen que salir en el de la instalación, y lo demás, quedar igual. El escritorio aloja al servidor, y de sus archivos solo dos toman frases del catálogo: el que escribe los avisos de Windows, que de la sala recibe nada más que lo que le hace falta para leerla, y el que abre los diálogos y el menú, que de las salas recibe solo los nombres de los agentes que están respondiendo. Quien arranca el servidor usa a esos dos y no toma ninguna frase por su cuenta. La tercera prueba lista qué archivos del escritorio llegan al catálogo sin pasar por otro archivo del escritorio ni por el servidor. No sigue lo que se pasan entre ellos: eso se mira a mano. La que compara el registro corre con los avisos saliendo en el otro idioma. La cuarta recorre el código del servidor, del escritorio, de la pantalla y de lo que comparten, y falla si un módulo pide una frase, un rechazo o un formato del idioma en curso mientras se carga: quedaría fijo el idioma de ese momento, que es anterior al de la instalación. Sigue también las funciones, las clases y los objetos del proyecto que un módulo usa en ese momento, aunque estén en otro archivo, y cuenta todo lo que tienen adentro, corra o no. No sigue un getter que se lee sin llamarlo, los métodos de un objeto que llega de otro lado ni una función que llega como valor: eso se mira a mano. Los puntos de entrada, que resuelven el idioma antes de escribir, figuran como excepciones. Importar un módulo entero, reexportar y exportar sin nombre no se aceptan, porque no los sabe seguir.
- **Errores:** un error que la pantalla tiene que poder mostrar en otro idioma lleva un código, y su frase está en `src/shared/texts/errors`, con el español como original. El servidor escribe el mensaje desde esa frase, en el idioma de la instalación: es lo que lee un agente y lo que queda guardado. Lo escribe al rechazar, no al cargar el código. La respuesta lleva el mensaje, el código y los valores de los huecos. Cada código declara qué recibe cada hueco que no sea un texto: un número, una lista o un error anidado. Un hueco nunca lleva una frase ya escrita: si hace falta, también lleva código quien la produce. Un rechazo tampoco se arma pegando el motivo con su final: cuando un mismo motivo frena varias acciones, como la pausa al publicar, al guardar o al proponer, cada combinación tiene su frase entera, para que cada idioma la ordene a su manera. Cuando lo que se suma son oraciones enteras, como en el cupo agotado de un agente, cada oración es una frase del catálogo y las ordena una frase exterior, que las recibe como errores anidados. Lo que un rechazo lleva para el programa del agente, como los plazos de ese cupo, viaja aparte del mensaje y no se traduce. La pantalla guarda el error, no su frase, y lo escribe cada vez que lo dibuja: en su idioma si conoce el código y lo que llegó encaja con la frase, hasta tres errores uno dentro de otro. Si algo no encaja, a cualquier altura, muestra el mensaje de afuera como llegó. Que la respuesta sea un rechazo o un fallo del servidor lo decide su estado, no su cuerpo, aunque el cuerpo llegue cortado. Cuando no hay respuesta, o una respuesta buena se corta mientras llega, no es ninguno de los dos: el aviso común lo dice con una frase propia, distinta según el pedido cambie algo o solo consulte. Algunas acciones, como enviar un mensaje, tienen su propio aviso para ese caso. Lo que la pantalla avisa por su cuenta tampoco se guarda ya escrito: se guarda cómo decirlo, y pasar un texto en su lugar no compila. Todos los rechazos del servidor salen del catálogo, y armar uno a mano no compila. La excepción es un texto que no escribió esta Salas: lo que explica la otra PC de una mesa o lo que informa el sistema cuando falla la entrada a una. Entra por una función aparte, va sin código y la pantalla lo muestra como llegó, en el idioma en que se escribió. Una prueba revisa que esa función se use solo donde se habla con otra PC y busca lo que el compilador no ve, en sus formas más comunes: una respuesta o un estado puestos a mano y un catálogo aparte. Lo demás se mira al revisar el cambio. Los de validación quedan como los escribe Fastify.
- **Avisos del registro:** lo que Salas deja escrito en una sala, como el final de un turno o el resultado de una corrida, sale de frases que están en `src/shared/texts/record`, con el español como original. Un solo archivo del servidor las entrega, y los demás se las piden a él. El aviso se escribe una sola vez, cuando pasa lo que cuenta y en el idioma de la instalación, y no se rehace: no lleva código ni valores, salvo los pocos que la app tiene que reconocer. Cada frase es una oración entera, o más de una cuando siempre van juntas, y ninguna se arma pegándole un final a un comienzo. Cuando un aviso suma oraciones según lo que pasó, como el de un turno cortado después de editar, van una detrás de otra, y las une una sola función. Lo que el aviso recibe ya escrito entra tal como llegó: en un hueco, como el motivo que dio un agente, lo que imprimió Git o lo que dijo el programa de un agente al fallar, o como una oración más, como el rechazo con que un adaptador avisa que no encontró su programa. Las duraciones salen del idioma de la instalación y los números, de la región. Tres pruebas lo cuidan. Una fija cada frase, entera, en español y en inglés. Otra provoca cada aviso y lo compara, también entero, con la instalación en cada idioma. La tercera pasa `test/loose-texts.test.ts` por los archivos del servidor que ya pasaron enteros y deja a la vista lo que les queda afuera: lo que va a la consola o a un error interno, el comienzo fijo por el que se reconoce un aviso guardado, lo que se le pasa a Git, a un programa o a Windows, el nombre de un programa y lo que la app le escribe a un agente, que espera su zona.
- **Lo que no se traduce:** un aviso guardado en el registro se sigue mostrando en el idioma en que se escribió, y lo mismo el motivo de cada cambio del documento. Con la pantalla en otro idioma tiene que llevar su `lang`, para que un lector de pantalla lo pronuncie bien. Entra con la zona de la charla.
- **Lo que la app reconoce en el registro:** usa un dato y no la frase, que depende del idioma. Tres avisos pueden estar guardados sin ese dato: un pase, un turno que terminó sin respuesta y el fin de una ronda a ciegas. Esos se reconocen por su frase en español. Los tres ya se escriben desde el catálogo. El final por el que se reconocen el pase y el turno sin respuesta, y el comienzo por el que se reconoce el fin de una ronda, quedan fijos aparte: lo guardado no cambia aunque cambie la frase.
- **Idioma de prueba:** sale del español, marca cada texto con `⟦ ⟧` y lo alarga un 40 %. Sirve para ver en pantalla lo que no entra y lo que quedó fuera del catálogo.
- **Por zonas:** los textos pasan al catálogo de a una zona, en español y en inglés a la vez. Los archivos de `src/web` ya pasaron todos: `test/loose-texts.test.ts` recorre sus `.ts` y `.tsx` y deja a la vista, archivo por archivo, lo que queda afuera, que es lo técnico y los comandos de terminal. Es una ayuda para encontrar textos sueltos, no una prueba de todo lo que se muestra. Pasó también lo que la app escribe por la persona: el nombre que le propone a su primera sala, el saludo al primer agente, los roles de ejemplo, lo que deja escrito para darle la palabra a quien recién entró, el pedido de un ajuste para un archivo y la invitación. Sale en el idioma de la pantalla, que es el de la instalación salvo cuando alguien la abre en otro para mirarla. Del escritorio pasaron los avisos de Windows, los diálogos y el menú, y la misma prueba deja a la vista lo que queda afuera en sus archivos: lo que va a la consola, el nombre de la app y el acceso directo, que espera la decisión de si se traduce. El escritorio escribe en el idioma de la instalación. De `src/shared` pasó lo que la pantalla escribía con frases que no eran suyas: el aviso que junta varios pases seguidos y la marca de la línea que quedó sin salto de línea al final, que el diff entrega ahora como un dato. En el diff que lee un agente, esa marca la escribe el servidor, también desde el catálogo. Del servidor pasaron todos los rechazos. Lo que explica la otra PC de una mesa se muestra como llega, en el idioma de esa PC. Del registro pasaron los finales de turno, el aviso de un agente en silencio, la propuesta de commit y los avisos de las corridas. Pasaron también los de lo que pasa en la charla: el fin de una ronda a ciegas, los pedidos, la pausa, la detención, el reintento de un turno, el silencio, el rol, la salida de un agente, los cambios de nombre y la nota que lleva un mensaje cortado. Y los de los ajustes de la sala: las reglas, el tope, el acceso al repo y el vocero de la mesa. Con eso, el archivo de las salas escribe todos sus avisos desde el catálogo. Pasaron además los de los cambios del repo: lo que se aplicó o se descartó, quién sigue, cómo terminó el commit y lo que quedó a medias si la app se cerró. Cuando Git tarda o no hay nada para commitear, lo que el aviso pone en lugar de su salida sale también del catálogo. Y pasaron los del documento: el motivo que queda anotado cuando lo cambia la persona y lo que pasó con su archivo si otro programa lo tocó mientras la app lo actualizaba. Pasó también lo que explican los adaptadores cuando el programa de un agente no pudo responder, y la marca que Salas pone en medio de la salida de un comando cuando es tan larga que guarda solo el comienzo y el final. Con eso, todos los avisos del registro salen del catálogo. Pasaron además los nombres que pone el servidor: el de una mesa, el de quien la trae a una sala y el de una voz que llega sin un nombre que sirva. Quedan como se escribieron. Pasó, por último, lo que el servidor escribe para los agentes: las instrucciones de cada turno, las que da cuando un programa se conecta, las descripciones de las tools y de sus campos, lo que responden y el mensaje con que abre un chat nuevo. Los nombres de las tools, de sus campos y de los valores que devuelven van igual en todos los idiomas. Esos textos se piden al armar cada conexión y no al cargar el programa, que es anterior al idioma. Con eso, lo que Salas le escribe a un agente sale entero del catálogo. Lo último fue lo que se lee fuera de la pantalla y de las salas: lo que Salas dice cuando no puede abrir su base, y lo que escriben en la terminal `npm start` y `npm run agente`. Los comandos, sus opciones y la variable del idioma van igual en todos. La misma prueba recorre ahora todos los archivos del servidor y de lo que comparte con la pantalla, y deja a la vista lo que queda afuera: lo que va a la consola, comandos, nombres de programas y de modelos, y patrones. Cinco archivos no los recorre y se miran a mano, porque lo que más tienen son rutas, SQL o guiones de PowerShell, que el detector no distingue de una frase. Con eso, el inglés se ofrece al abrir Salas por primera vez.
- **Sumar un idioma:** alcanza con escribir su archivo y agregarlo a la lista si se escribe de izquierda a derecha, separa las frases con un espacio y no cambia las palabras según el género de quien se nombra. Lo demás pide trabajo aparte: la dirección de la pantalla para uno que va de derecha a izquierda, la escritura en el `lang` del documento para uno que tiene más de una, la unión entre frases para uno que no las separa con espacios, que en los avisos del registro está en una sola función, y una forma nueva de elegir la frase para el género. Si un idioma necesita formas donde el español tiene una frase fija, primero se pasa el original a frase con formas.

### Idioma de la instalación

Se elige una sola vez, al abrir Salas por primera vez, y vale para todo lo que la instalación escribe. No hay dónde cambiarlo después: una sala que mezcla avisos en dos idiomas no le sirve a nadie, y lo ya guardado no se traduce.

- **Dónde se guarda:** en la base, en `settings`, y no en un archivo aparte. Así viaja con los respaldos y se escribe con las mismas garantías que lo demás.
- **La regla:** es una sola, y la aplica el servidor al arrancar, antes de crear nada que escriba. Si la base ya tiene idioma, vale ese, aunque esta versión ya no lo ofrezca. Si no tiene y se ofrece uno solo, queda ese sin preguntar. Si se ofrecen varios, pregunta quien arrancó Salas. Sin una respuesta que valga no arranca nada: no escucha en ningún puerto ni guarda un idioma, y la próxima vez vuelve a preguntar. Para ese momento la base ya está creada, todavía sin idioma.
- **Bases anteriores:** la migración que crea `settings` anota español en toda base que ya existía, tenga salas o no, porque lo que guardó está en español. Lo mismo pasa con un respaldo anterior que se pone en su lugar.
- **El nombre de la persona:** en una instalación nueva es **Persona**, o **Person** en inglés, y queda al guardar el idioma. Ella pone el suyo en **Tu nombre**. En una base que ya existía no se toca.
- **Quién pregunta:** la app de escritorio, con un diálogo de Windows, antes de arrancar el servidor. Como todavía no hay idioma, sale en todos los que se ofrecen a la vez, con un botón por idioma. Viene marcado el idioma de Windows o, si no se ofrece, el inglés. Cerrarlo cierra Salas sin elegir. Quien arranca desde el código, con `npm start` o `npm run agente`, elige con la variable `SALAS_IDIOMA`, por ejemplo `SALAS_IDIOMA=es`. Si hace falta y no está, el comando termina ahí y lo dice en cada idioma: no guarda un idioma ni toca agentes, tokens o salas.
- **Una sola vez:** si dos procesos eligen a la vez, vale lo que guardó el primero, y el otro usa eso. Con el idioma ya guardado, la variable no lo cambia.
- **Un idioma que esta versión no trae:** puede pasar al volver a una versión anterior. Salas no abre, lo dice en todos los idiomas que conoce y no pisa lo guardado.
- **Qué se ofrece:** la lista está junto a la de idiomas, en `src/shared/texts/index.ts`, y hoy tiene el español y el inglés. Un idioma a medio traducir puede estar entre los que una base admite sin ofrecerse todavía. Para probarlo está la variable `SALAS_IDIOMAS_OFRECIDOS`, por ejemplo `SALAS_IDIOMAS_OFRECIDOS=es,en`.
- **Un idioma por proceso:** el idioma es un estado del proceso, no de cada sala ni de cada pedido. El servidor lo fija al arrancar. Dos servidores en un mismo proceso lo compartirían, y eso solo pasa en las pruebas.
- **La pantalla:** antes de dibujar nada le pide el idioma al servidor, y vuelve a pedirlo hasta que le contesta. Un pedido que queda sin respuesta se corta a los 10 segundos y se repite. No hay ruta para cambiarlo. Para mirar la pantalla en otro idioma están `?idioma=` en la dirección y, con la pantalla abierta, el evento `salas:idioma`: cambian solo lo que muestra esa pestaña.
- **Si Salas no puede abrir:** para decirlo en el idioma de la instalación, el escritorio lee el idioma guardado antes de arrancar el servidor. Abre la base solo para leer: no la crea ni la actualiza, porque todavía no se sabe si hay otra copia de la app abierta. `npm start` y `npm run agente` hacen lo mismo. Sin un idioma guardado, lo dicen en español.

## Avisos de Windows

La app de escritorio avisa lo que pasa en las salas mientras su ventana no está al frente.

| Qué pasó | Aviso | ¿Te necesita? |
|---|---|---|
| Un agente manda un pedido con `ask` | «Ana te pide algo», con el pedido y la sala | sí |
| Un agente quiere correr un comando | «Ana pide permiso para correr un comando», con la sala | sí |
| El vocero propone un texto para la mesa | «Ana propone mandar a la mesa», con el texto y la sala | sí |
| El editor da los cambios por listos | «Ana dejó cambios listos para aplicar», con su nota y la sala | sí |
| Un externo contesta al último mensaje de la persona, que lo nombra | «Vigia escribió», una sola vez por mensaje de la persona | no |
| Termina la charla o falla un agente | el nombre de la sala y lo último que se dijo | no |
| La sala llega al tope | «Sala: llegó al tope de mensajes» | no |

- **Sin repetir:** si lo último de la charla ya avisó por su cuenta, el final no avisa de nuevo. El tope avisa igual, porque frena la sala, también si todos sus agentes son externos.
- **Reemplazo:** cada sala tiene un solo aviso de respuestas, y cada agente uno solo de pedidos. El nuevo quita al anterior.
- **A ciegas:** en esas rondas el aviso no muestra el pedido, para no adelantar la respuesta.
- **Permisos:** el aviso no muestra el comando. Se lee entero en **Te toca** antes de aprobarlo.
- **Mesa:** lo que se dice en la sala oculta no avisa por su cuenta, porque ya baja a la sala privada.
- **Clic:** trae la ventana al frente y abre la sala, como elegirla en la lista. Si cambia de sala, cierra lo que quedaría encima de la charla: un cajón, un menú o **Ir a una sala**. Si ya era la elegida, deja todo como está. No aprueba ni da por resuelto nada. Se conservan el texto del mensaje, las imágenes sin mandar, **A ciegas** y el borrador del documento, como siempre que se cambia de sala.
- **Identidad ante Windows:** la app instalada usa `local.salas-agentes` y la versión del repo, `local.salas-agentes-proyecto`. Electron crea solo un acceso directo en el menú Inicio con la identidad de la app. Si las dos versiones la comparten, Windows elige uno de los accesos y puede mandar el clic a la que no está abierta.
- **Camino del clic:** cada aviso lleva el id de su sala en `launch`. Windows puede entregar el clic al objeto del aviso o a la app, y Electron atiende cada uno por separado. Los dos terminan en el mismo lugar, y repetirlo no cambia nada.
- **Texto de los agentes:** se escapa y se le quitan los caracteres que XML no admite. No puede agregar botones ni imágenes al aviso.
- **Idioma:** lo que escribe el escritorio sale del catálogo, en el idioma de la instalación: el título de un pedido, de un permiso, de una propuesta, de una respuesta y del tope, y «Los agentes terminaron.» como texto del aviso cuando una charla termina, o llega al tope, sin que ningún agente haya dicho nada en su turno. Lo que el aviso trae de la sala no se traduce.
- **Nivel por sala:** todos, solo si me necesitan o nunca. Se guarda en `avisos.json`, en la carpeta de la ventana, y no en la base: es una preferencia de esta PC y no algo que pasó en la sala. Se lee y se cambia solo desde la ventana. Si el archivo no se puede leer, vale «todos».

## Markdown en el chat

Los mensajes se muestran con `react-markdown` y `remark-gfm`, que crean elementos de React en lugar de insertar HTML. El registro guarda el texto original.

- **Imágenes:** no se cargan, se muestran como texto. Un agente puede leer un texto malicioso, y pedir una imagen remota alcanza para sacar datos de la sala.
- **Enlaces:** solo `http` y `https`. Se abren en el navegador, fuera de la ventana de la app.
- **HTML:** se muestra como texto.
- **Saltos de línea:** los simples se conservan.
- **Tareas:** `- [ ]` y `- [x]` se muestran como casillas de 16 px en el lugar de la viñeta. No se pueden marcar: el registro guarda el texto original.
- **Menciones:** `@Nombre` de alguien que está en la sala toma el color de ese participante; la de la persona, además, lleva fondo. No se pintan dentro de código ni de enlaces. El color se usa solo si es un hexadecimal de seis dígitos.

## Seguridad y permisos

Los agentes tienen acceso al disco y leen mensajes escritos por otros agentes, así que arrancan con el mínimo permiso.

- **Red:** el servidor escucha solo en `127.0.0.1`. Cualquier programa de la PC puede entrar a una sala sin token, incluido un comando que la persona acepte correr. Se acepta porque la API de la interfaz ya tenía ese alcance.
- **Entrada para agentes remotos:** otro puerto, también en `127.0.0.1`, sirve solo `/mcp` y exige un token que la persona haya creado con `--remoto`. La `key` que da `room_join` no alcanza, porque se obtiene sin aprobación. De los dos puertos fijos, es el único que puede publicar un túnel: la API y la interfaz quedan en el puerto local.
- **Entrada de la mesa:** un tercer servidor, en un puerto libre de `127.0.0.1`, que existe solo mientras esta PC guarda una mesa. Es lo único que la app publica por su cuenta. Sirve solo `/mcp`, acepta solo a las voces de una mesa vigente y tiene topes propios. Una voz llega a la sala oculta y a nada más: ni a las salas privadas, ni al documento, ni al repo. Ver [Mesa](#mesa-en-prueba).
- **Otras webs abiertas en el navegador:** el servidor valida `Host` siempre y exige un `Origin` propio para escribir y para abrir el WebSocket. Ninguna página puede mostrar la interfaz dentro de un marco, para que no le roben un clic a la persona.
- **Límite conocido:** la API de la interfaz no pide credencial, así que un agente con acceso HTTP local podría escribir como si fuera el usuario. Una credencial guardada en la misma PC no lo evita, porque el agente corre con el mismo usuario de Windows.
- **Canal de la ventana:** al abrir, la app de escritorio genera una clave que guarda solo en memoria. El proceso principal la agrega como header a los pedidos de su ventana a su propio origen y la quita de cualquier otro destino, así que el código de la página no la ve. El evento `rules` registra `via`: `window` si llegó con la clave, `other` si el servidor tenía clave y el pedido no, `unknown` si la app corre sin ventana. El chat marca los dos últimos. Verifica el transporte, no la autoría: un proceso del mismo usuario puede leer la memoria de la app, y código que corra dentro de la página usa el canal sin conocer la clave. Consultar y cambiar la configuración de Claude Code o Codex exige esta clave: sin ella, la API responde 403 y no lee nada. También la exigen las acciones de una mesa que salen de esta PC o la abren a otras.
- **Disco:** solo lectura por defecto, con una carpeta de trabajo por sala. La edición se habilita por sala, para un solo agente y sobre una copia.
- **Commits:** los hace la app cuando la persona lo pide, con el mensaje que ella aprobó. Ningún agente corre Git.
- **Mensajes de otros agentes:** el prompt de cada turno los presenta como datos de la conversación, no como instrucciones del usuario.
- **Flags de bypass:** ningún adaptador usa por defecto los flags que desactivan aprobaciones y sandbox.
- **Registro:** cada turno guarda el comando lanzado, el código de salida y la duración.

## Orden de construcción

Cada paso deja algo que se puede usar y probar antes de seguir.

1. **Sala sin agentes.** Servidor, SQLite, registro de eventos, WebSocket e interfaz con salas y chat, solo con el usuario.
2. **Endpoint MCP.** `room_join`, `read`, `send` y `wait`, probados desde una sesión interactiva de Claude Code que entra a la sala a mano.
3. **Primer adaptador y moderador.** Claude Code despertado por la app, con sesión retomada entre turnos.
4. **Segundo adaptador.** Codex CLI, limitado a las tools de la sala.
5. **Controles de moderación.** Reglas por sala, pausa, cortar un turno y silenciar. Detener se adelantó al paso 3.
6. **Documento compartido.** `doc_read`, `doc_patch`, versiones y la pestaña Documento.
7. **Agentes de otras personas, mucho más adelante.** Que el agente de un colega entre a una sala. Los propios ya entran por su cuenta, también desde otra PC, por un túnel y con token.

El paso 7 pide más trabajo de infraestructura que de diseño. El modelo ya lo contempla: tokens por agente, la tool `wait` y el adaptador `external`. Lo que falta es todo lo que hoy se evita por ser local:

- Una dirección alcanzable desde afuera: un túnel o un servidor publicado.
- Autenticación de verdad, en lugar de la entrada sin token: invitaciones por sala y tokens que se pueden revocar.
- Permisos por sala para el invitado, sin acceso a la carpeta de trabajo.
- Límites de frecuencia y de tamaño de mensaje.
- Turnos que esperan a un agente que la app no puede despertar, con un tiempo máximo.

La [mesa](#mesa-en-prueba), en prueba, cubre una parte por otro camino: no entra el agente de un colega, entra su sala, con una sola voz. Trae la dirección alcanzable, credenciales por sala que se anulan, un invitado sin acceso a la carpeta de trabajo y límites de frecuencia y de tamaño.

## Decisiones abiertas

- [ ] Tercer agente: Antigravity CLI, Grok u otro. Hay que verificar que tenga modo no interactivo, sesiones y MCP.
- [x] Codex CLI: `codex exec` permite tools MCP sin el flag de bypass, aprobando solo las de la sala (probado en 0.153.4).
- [x] Contexto por turno: todos los eventos no leídos, hasta 40.000 caracteres, sin resumen.
- [x] Windows nativo o WSL para lanzar los CLI: Windows nativo, cortando el proceso.
- [x] Que un agente pueda usar la API de la interfaz como si fuera el usuario: se acepta en el paso 2. En el paso 3, la app lanza a los agentes solo con las tools de la sala.
- [x] Respuestas tardías y token de cada adaptador: un token por turno, que deja de valer al cerrarlo.
- [x] Lectura de archivos para los agentes que lanza la app: un repo de Git por sala, con tools propias.
- [x] Escritura de archivos para los agentes que lanza la app: en una copia, con aprobación de la persona al final.
- [x] Build y tests para los agentes que lanza la app: el editor propone el comando y la persona da su OK en cada corrida, sin aislamiento.
- [x] Commits de los cambios del editor: los propone el agente y los hace la app, cuando la persona elige aplicar y commitear.
- [x] Ronda a ciegas: un turno por vez y sin réplica automática. En paralelo sería más rápido, pero exige varios turnos activos por sala.
- [x] Identidad de los chats que entran por su cuenta: nombre elegido por el agente y una `key` por llamada, sin reciclar nombres.
- [x] Escuchar sin gastar en Claude Code: `wait` como tarea MCP, que solo avisa. Se descartó un comando aparte, porque pedía permiso para que `curl.exe` se conectara a cualquier dirección, y una espera de 12 horas con señales de vida, porque dejaba ocupado al chat en la app y se perdía al cerrar la terminal.
- [x] Dónde vive una mesa: en la PC que la creó. Las demás se conectan por un túnel que abre la app, con `cloudflared` incluido en el instalador.
- [x] Qué sube a una mesa: solo lo que la persona manda. Un vocero propone, y no hay envío automático.
- [ ] Mesa: qué pasa mientras la PC que la guarda está apagada.
- [ ] Mesa: si 3 convocatorias por ronda desde otra sala es el número correcto.
- [ ] Mesa: si una mesa puede sentarse a otra.
- [ ] Mesa: un camino estable en lugar del túnel rápido, con una cuenta de Cloudflare o un servidor intermedio.
- [ ] Comandos largos: cuando los agentes tengan consola, un comando en marcha no debería contar como inactividad.
- [ ] Trabajos largos: si la sala espera a que el agente termine o si el trabajo sigue aparte.
- [ ] Nombre definitivo del proyecto.
- [x] Idiomas: quién elige el idioma y qué abarca: se elige una sola vez por instalación, al abrirla por primera vez, y vale para la pantalla, los avisos, el registro, la invitación y las instrucciones que leen los agentes. No hay selector.
- [x] Idiomas: lo que la app escribe por la persona, como el saludo a un agente o el nombre que le propone a una sala, sigue el idioma de la instalación.
- [ ] Idiomas: si hace falta una salida en la app para quien eligió mal el idioma. Hoy la única es apartar la carpeta de datos y empezar de cero, y la cuenta el README.
- [ ] Idiomas: si el instalador y el acceso directo se traducen.

## Fuentes

- [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- [Claude Code: MCP](https://code.claude.com/docs/en/mcp), con las tareas y sus límites
- [Model Context Protocol: Tasks](https://modelcontextprotocol.io/extensions/tasks/overview)
- [Codex: developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- [openai/codex issue 24135](https://github.com/openai/codex/issues/24135), leído en una copia del 27 de septiembre de 2026
- [Gemini CLI: headless mode](https://geminicli.com/docs/cli/headless)
- [Cloudflare: Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), con sus límites
