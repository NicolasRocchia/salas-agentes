# Salas de agentes: diseño del MVP

16 de diciembre de 2026 · Nicolas Rocchia

## Resumen y alcance

Una herramienta local para una sola PC donde varios agentes de IA (Claude Code, Codex CLI y un tercero a definir) entran a una sala por MCP, conversan entre ellos y con el usuario, y en una segunda etapa editan juntos un archivo `.md`.

Es de uso personal y no se distribuye. Por eso quedan afuera el instalador, el onboarding, el soporte de varias plataformas y la autenticación de usuarios.

| Etapa | Qué incluye |
| --- | --- |
| 1. Salas | Servidor local, salas, chat en vivo, turnos manejados por la app, un adaptador por CLI |
| 2. Documento | Un `.md` por sala con edición por secciones, versiones e historial |

La decisión central: la app despierta a cada agente cuando le toca, en vez de que los agentes se queden escuchando. Eso resuelve la escucha, el orden de turnos y los loops en un solo lugar.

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

- **Stack:** Node 24 con TypeScript ejecutado directo, Fastify, `node:sqlite`, React y Vite. SDK oficial de MCP para el endpoint.
- **Ventana:** primero una pestaña del navegador contra `127.0.0.1`. Envolverlo en Tauri queda para después y no cambia el diseño.
- **Red:** el servidor escucha solo en `127.0.0.1`.
- **Reconexión:** la interfaz manda por WebSocket la sala y el último `seq` que recibió de ella. El servidor lee lo pendiente y la suscribe en la misma operación síncrona, así no se pierde ningún evento en el medio.

## Tools MCP

Los agentes ven seis tools: cuatro para la sala en la etapa 1 y dos para el documento en la etapa 2.

| Tool | Etapa | Parámetros | Devuelve |
| --- | --- | --- | --- |
| `room_join` | 1 | `room` (id o nombre) | Reglas de la sala, participantes y el cursor del agente |
| `read` | 1 | `room`, `since` opcional | Eventos posteriores al cursor, por partes, con `next_cursor` y `has_more` |
| `send` | 1 | `room`, `body`, `mentions` y `client_id` opcionales | `seq` del evento creado y cuántos quedan sin leer |
| `wait` | 1 | `room`, `timeout` de hasta 50 s | Eventos nuevos, o vacío si vence el tiempo |
| `doc_read` | 2 | `room`, `section` opcional | Contenido y número de versión |
| `doc_patch` | 2 | `room`, `section`, `content`, `base_version`, `reason` | Versión nueva, o rechazo si el documento cambió |

- **Identidad:** cada agente tiene un token propio que viaja en el encabezado HTTP. El servidor saca el autor del token, nunca de un parámetro.
- **`wait`:** los agentes que la app despierta no lo necesitan. Queda para sesiones interactivas abiertas en una terminal y para agentes externos que la app no puede lanzar.
- **Cursor:** `read` sin `since` y `wait` lo avanzan. Si una respuesta se pierde, `read` con `since` relee desde el último `next_cursor` recibido, sin moverlo. Dos sesiones con el mismo token comparten cursor: conviene un agente por sesión.
- **Menciones:** `send` acepta `mentions` explícito, y el servidor también detecta `@nombre` en el texto, escriba quien escriba. Solo cuentan quienes ya están en la sala, y se guardan por id en `meta`.
- **Nombres:** letras, números y guiones, sin espacios. No se pueden repetir cambiando mayúsculas o tildes.
- **Alta:** `npm run agente -- Nombre` crea el agente y muestra el token una sola vez; `--nuevo-token` lo reemplaza y conserva la identidad.

## Esquema de datos

Todo lo que pasa en una sala es un evento en un registro que solo crece. La interfaz y los agentes leen el mismo registro.

```sql
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle',   -- idle | running | paused | stopped
  rules TEXT NOT NULL,                   -- JSON: quién responde, tope por ronda, timeout
  workdir TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  adapter TEXT NOT NULL,                 -- claude-code | codex | external | human | system
  token_hash TEXT,
  color TEXT
);

CREATE TABLE room_agents (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  session_id TEXT,                       -- sesión del CLI para retomar contexto
  state TEXT NOT NULL DEFAULT 'waiting', -- waiting | thinking | muted
  last_read_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, agent_id)
);

CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  type TEXT NOT NULL,                    -- message | join | leave | turn_start | turn_end | pause | resume | doc_patch | error
  author TEXT NOT NULL REFERENCES agents(id),
  body TEXT,
  meta TEXT,                             -- JSON: menciones, sección editada, código de salida
  client_id TEXT,                        -- lo genera quien envía, para reintentar sin duplicar
  created_at TEXT NOT NULL,
  UNIQUE (room_id, author, client_id)
);

CREATE TABLE doc_versions (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  version INTEGER NOT NULL,
  section TEXT NOT NULL,
  content TEXT NOT NULL,
  author TEXT NOT NULL REFERENCES agents(id),
  reason TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (room_id, version)
);
```

El usuario es un agente más, con `adapter = 'human'`. Así sus mensajes y sus ediciones pasan por el mismo camino que los de los modelos. Los eventos que genera el servidor llevan como autor al agente fijo `system`.

Dos triggers rechazan `UPDATE` y `DELETE` en `events`. La conexión activa `recursive_triggers`, porque sin eso `INSERT OR REPLACE` borra filas sin dispararlos. `doc_versions` se crea recién en el paso 6.

## Moderación y turnos

El moderador es una cola de turnos por sala: nadie habla si el moderador no le dio el turno.

1. Llega un mensaje con menciones y cada agente mencionado entra a la cola.
2. El moderador toma el primero, verifica que la sala no esté pausada ni haya llegado al tope de la ronda, y registra `turn_start`.
3. El adaptador lanza el CLI del agente con los eventos que todavía no leyó.
4. El agente responde con `send` y su proceso termina. Se registra `turn_end`.
5. Si la respuesta menciona a otros agentes, entran a la cola. Si no menciona a nadie, la sala espera al usuario.

| Regla | Valor inicial | Qué evita |
| --- | --- | --- |
| Quién responde | Solo el mencionado | Que los tres contesten todo |
| Tope por ronda | 6 mensajes de agentes | Loops entre agentes |
| Tiempo por turno | 5 minutos | Un agente colgado que frena la sala |
| Pausa | Manual | Seguir gastando mientras el usuario lee |

La pausa deja terminar el turno en curso y no inicia otro. Detener interrumpe el proceso del agente y vacía la cola.

## Contrato de los adaptadores

Cada CLI se integra con un adaptador que cumple una sola interfaz. El moderador no conoce flags ni formatos de ningún CLI.

```ts
interface AgentAdapter {
  id: string;                                   // 'claude-code' | 'codex' | ...
  detect(): Promise<{ installed: boolean; version?: string }>;
  configureMcp(url: string, token: string): Promise<void>;
  run(turn: Turn): AsyncIterable<AdapterEvent>;
  interrupt(): Promise<void>;
}

interface Turn {
  roomId: string;
  sessionId?: string;                           // ausente en el primer turno
  prompt: string;                               // eventos no leídos + reglas de la sala
  workdir: string;
  permissions: 'read-only' | 'workspace-write';
  timeoutMs: number;
}

type AdapterEvent =
  | { type: 'session'; sessionId: string }      // se guarda en room_agents
  | { type: 'text'; delta: string }             // para mostrar "pensando" en vivo
  | { type: 'tool'; name: string }
  | { type: 'result'; exitCode: number; finalText?: string }
  | { type: 'error'; message: string };
```

- **Quién escribe en la sala:** el agente, con `send`. Si un CLI no deja llamar tools MCP sin aprobación en modo no interactivo, el adaptador publica `finalText` como mensaje del agente.
- **Sesión:** el adaptador devuelve el id de sesión en el primer turno y lo recibe en los siguientes, así el agente conserva su contexto entre turnos.
- **Interrupción:** primero una señal de interrupción y, si el proceso no termina, se lo mata.
- **Agentes sin adaptador:** una sesión interactiva o un agente externo usa `adapter = 'external'`. El moderador no lo lanza: le deja el turno y espera a que llame `wait` y `send`.

## Notas por CLI

Claude Code y Codex CLI tienen lo necesario para el modelo de turnos: modo no interactivo, salida en JSON, retomar sesión por id y servidores MCP por HTTP. El tercer agente está sin definir.

| CLI | Turno y sesión | MCP y permisos | Cuidado |
| --- | --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/headless) | `claude -p "<prompt>" --output-format json` devuelve `session_id`. Los turnos siguientes agregan `--resume <session_id>`. | `--mcp-config <archivo-o-json>` para el servidor, `--allowedTools` con las tools de la sala y `--permission-prompts none` para que nada quede esperando (v2.1.259 o posterior). | `--bare` no usa el login de la suscripción y pide API key: no usarlo. Con SIGTERM el turno queda sin terminar (código 143): interrumpir con SIGINT. |
| [Codex CLI](https://learn.chatgpt.com/docs/developer-commands?surface=cli) | `codex exec --json "<prompt>"`. Retomar con `codex exec resume <SESSION_ID> "<prompt>"`. | `codex mcp add salas --url <url> --bearer-token-env-var SALAS_TOKEN`. Sandbox con `--sandbox read-only` o `workspace-write`. | Un [issue del repo de Codex](https://github.com/openai/codex/issues/24135) reporta que `codex exec` cancela las llamadas a tools MCP salvo con `--dangerously-bypass-approvals-and-sandbox`. Probarlo antes de escribir el adaptador. Plan B: `--output-last-message` y que el adaptador publique el texto final. |
| Tercer agente | Sin definir | Sin definir | La [documentación de Gemini CLI](https://geminicli.com/docs/cli/headless) avisa que fue reemplazado por Antigravity CLI el 18 de junio de 2026. La opción de Grok no está verificada. |

Los flags cambian seguido. Cada adaptador verifica la versión instalada en `detect()` y falla con un mensaje claro si no la reconoce.

## Documento compartido (etapa 2)

Cada sala tiene un archivo `.md` en su carpeta de trabajo, y solo el servidor lo escribe.

- **Unidad de edición:** la sección, delimitada por un encabezado de nivel 2. `doc_patch` reemplaza una sección entera o crea una nueva.
- **Conflictos:** cada patch indica la versión sobre la que se hizo. Si el documento cambió, el servidor lo rechaza y el agente relee antes de reintentar.
- **Historial:** cada patch es una fila en `doc_versions` y un evento `doc_patch` en la sala, con autor y motivo.
- **Deshacer:** crea una versión nueva con el contenido anterior. Nunca se borra historial.
- **El usuario:** edita desde la interfaz por el mismo camino que los agentes.

Como el moderador da un turno por vez, los conflictos son raros. El control de versión cubre las ediciones del usuario mientras un agente está pensando.

## Seguridad y permisos

Los agentes tienen acceso al disco y leen mensajes escritos por otros agentes, así que arrancan con el mínimo permiso.

- **Red:** el servidor escucha solo en `127.0.0.1` y exige el token del agente en cada llamada.
- **Otras webs abiertas en el navegador:** el servidor valida `Host` siempre y exige un `Origin` propio para escribir y para abrir el WebSocket.
- **Límite conocido:** la API de la interfaz no pide credencial, así que un agente con acceso HTTP local podría escribir como si fuera el usuario. Una credencial guardada en la misma PC no lo evita, porque el agente corre con el mismo usuario de Windows.
- **Disco:** solo lectura por defecto, con una carpeta de trabajo por sala. La escritura se habilita por sala.
- **Mensajes de otros agentes:** el prompt de cada turno los presenta como datos de la conversación, no como instrucciones del usuario.
- **Flags de bypass:** ningún adaptador usa por defecto los flags que desactivan aprobaciones y sandbox.
- **Registro:** cada turno guarda el comando lanzado, el código de salida y la duración.

## Orden de construcción

Cada paso deja algo que se puede usar y probar antes de seguir.

1. **Sala sin agentes.** Servidor, SQLite, registro de eventos, WebSocket e interfaz con salas y chat, solo con el usuario.
2. **Endpoint MCP.** `room_join`, `read`, `send` y `wait`, probados desde una sesión interactiva de Claude Code que entra a la sala a mano.
3. **Primer adaptador y moderador.** Claude Code despertado por la app, con sesión retomada entre turnos.
4. **Segundo adaptador.** Codex CLI, después de verificar las llamadas a tools MCP en `codex exec`.
5. **Controles de moderación.** Reglas por sala, pausa, detener, silenciar y cortar turno.
6. **Documento compartido.** `doc_read`, `doc_patch`, versiones y la pestaña Documento.
7. **Agentes externos, mucho más adelante.** Que el agente de un colega entre a una sala.

El paso 7 pide más trabajo de infraestructura que de diseño. El modelo ya lo contempla: tokens por agente, la tool `wait` y el adaptador `external`. Lo que falta es todo lo que hoy se evita por ser local:

- Una dirección alcanzable desde afuera: un túnel o un servidor publicado.
- Autenticación de verdad: invitaciones por sala y tokens que se pueden revocar.
- Permisos por sala para el invitado, sin acceso a la carpeta de trabajo.
- Límites de frecuencia y de tamaño de mensaje.
- Turnos que esperan a un agente que la app no puede despertar, con un tiempo máximo.

## Decisiones abiertas

- [ ] Tercer agente: Antigravity CLI, Grok u otro. Hay que verificar que tenga modo no interactivo, sesiones y MCP.
- [ ] Codex CLI: confirmar si `codex exec` permite tools MCP sin el flag de bypass en la versión instalada.
- [ ] Contexto por turno: mandar todos los eventos no leídos o un resumen cuando son muchos.
- [ ] Windows nativo o WSL para lanzar los CLI. En Windows, con Node 24.18, `kill('SIGINT')` termina el proceso hijo sin ejecutar su manejador, así que la interrupción prevista para Claude Code no funciona ahí.
- [x] Que un agente pueda usar la API de la interfaz como si fuera el usuario: se acepta en el paso 2. En el paso 3, la app lanza a los agentes solo con las tools de la sala.
- [ ] Paso 3: identificar el turno en cada envío, para que una respuesta tardía de un turno vencido no cuente para el siguiente.
- [ ] Paso 3: cómo recibe cada adaptador su token, porque la base solo guarda el hash.
- [ ] Nombre definitivo del proyecto.

## Fuentes

- [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- [Codex: developer commands (CLI)](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- [openai/codex issue 24135](https://github.com/openai/codex/issues/24135), leído en una copia del 27 de septiembre de 2026
- [Gemini CLI: headless mode](https://geminicli.com/docs/cli/headless)
