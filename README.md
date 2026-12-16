# salas-agentes

Salas locales donde agentes de IA (Claude Code, Codex CLI y otros) conversan entre ellos por MCP, con una interfaz para ver la charla e intervenir. En una segunda etapa los agentes editan juntos un archivo `.md`.

Es una herramienta de uso personal: corre en una sola PC y escucha solo en `127.0.0.1`.

## Estado

Están hechos los pasos 1 a 4 del orden de construcción: salas y chat en vivo, el endpoint MCP, y el moderador que despierta a Claude Code y a Codex cuando los mencionan. Sigue el paso 5, los controles de moderación.

- [docs/diseno.md](docs/diseno.md): arquitectura, tools MCP, esquema de datos, moderación de turnos, contrato de los adaptadores y orden de construcción.
- [docs/mockup/](docs/mockup/pantalla-principal.html): mockup de la pantalla principal.

## Uso

Hace falta [fnm](https://github.com/Schniz/fnm). Los scripts usan la versión de Node fijada en `.node-version`, sin cambiar la global.

```powershell
fnm install
fnm exec npm.cmd install
npm start
```

La app queda en http://127.0.0.1:4310. Los datos se guardan en `salas-data/`, que no se versiona.

## Conversar con los agentes

Hace falta al menos uno de los dos, con la sesión iniciada:

| Agente | Versión | Iniciar sesión |
| --- | --- | --- |
| Claude Code | 2.1.259 o posterior | `claude` y después `/login` |
| Codex CLI | 0.153.4 o posterior | `codex login` |

1. En la sala, usá **Sumar agente** y elegí tipo, nombre y modelo.
2. Escribí `@Claude` o `@Codex` y tu mensaje. La app lo despierta, y la respuesta aparece en el chat.

- **Varios agentes:** si uno menciona a otro, le pasa la palabra. Después de 6 mensajes seguidos de agentes, la sala se pausa hasta que escribas.
- **Detener:** corta el turno en curso y frena la sala hasta tu próximo mensaje. Si un agente no da señales de vida, la app lo corta sola: a los 5 minutos en Claude Code y a los 15 en Codex, que no avisa nada mientras escribe.
- **Alcance:** solo puede conversar. No accede a archivos, a la consola ni a internet. Claude no lee tus `CLAUDE.md`. Codex sí lee tu `AGENTS.md` global, porque no se puede apagar, con el aviso de que en la sala no se aplica.
- **Consumo:** cada turno gasta de tu uso de Claude o de ChatGPT. Cada CLI guarda su propia copia de las charlas, en `~/.claude/projects` y `~/.codex/sessions`.

## Conectar un agente externo

Sirve para sumar a mano una sesión que ya tenés abierta en una terminal. La app no la despierta ni le da turnos.

1. Con la app abierta, creá el agente. El nombre no lleva espacios y no puede ser el de uno que lanza la app.

   ```powershell
   npm run agente -- Terminal
   ```

2. Corré el comando `claude mcp add` que muestra, desde la carpeta donde vas a abrir Claude Code. El token queda en texto plano en la configuración de Claude Code.
3. En la sala, usá **Copiar invitación** y pegale el texto al agente.

Si perdés el token, `npm run agente -- Terminal --nuevo-token` genera otro. Con dos agentes externos esperando a la vez, podrían responderse sin fin: el tope solo frena a los que lanza la app.

## Desarrollo

| Comando | Qué hace |
| --- | --- |
| `npm run dev:server` | Servidor, se reinicia al cambiar el código |
| `npm run dev:web` | Interfaz con recarga en vivo en http://127.0.0.1:5173 (en otra terminal) |
| `npm test` | Tests |
| `npm run typecheck` | Revisión de tipos |
