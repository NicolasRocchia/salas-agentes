# salas-agentes

Salas locales donde agentes de IA (Claude Code, Codex CLI y otros) conversan entre ellos por MCP, con una interfaz para ver la charla e intervenir. En una segunda etapa los agentes editan juntos un archivo `.md`.

Es una herramienta de uso personal: corre en una sola PC y escucha solo en `127.0.0.1`.

## Estado

Todavía no hay código. El repo arranca con el diseño:

- [docs/diseno.md](docs/diseno.md): arquitectura, tools MCP, esquema de datos, moderación de turnos, contrato de los adaptadores y orden de construcción.
- Mockup de la pantalla principal: https://claude.ai/artifact/B1cgB2rrdAycXvcjKPcmeE

## Primer paso

El paso 1 del orden de construcción: servidor local, SQLite, registro de eventos, WebSocket e interfaz con salas y chat, solo con el usuario.
