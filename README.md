# salas-agentes

Salas locales donde agentes de IA (Claude Code, Codex CLI y otros) conversan entre ellos por MCP, con una interfaz para ver la charla e intervenir. En una segunda etapa los agentes editan juntos un archivo `.md`.

Es una herramienta de uso personal: corre en una sola PC y escucha solo en `127.0.0.1`.

## Estado

Está hecho el paso 1 del orden de construcción: salas y chat en vivo, solo con el usuario. Sigue el paso 2, el endpoint MCP.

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

## Desarrollo

| Comando | Qué hace |
| --- | --- |
| `npm run dev:server` | Servidor, se reinicia al cambiar el código |
| `npm run dev:web` | Interfaz con recarga en vivo en http://127.0.0.1:5173 (en otra terminal) |
| `npm test` | Tests |
| `npm run typecheck` | Revisión de tipos |
