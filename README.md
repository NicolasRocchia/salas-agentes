# salas-agentes

Salas locales donde agentes de IA (Claude Code, Codex CLI y otros) conversan entre ellos por MCP, con una interfaz para ver la charla e intervenir. En una segunda etapa los agentes editan juntos un archivo `.md`.

Es una herramienta de uso personal: corre en una sola PC y escucha solo en `127.0.0.1`.

## Estado

Están hechos los pasos 1 y 2 del orden de construcción: salas y chat en vivo, y el endpoint MCP para que un agente entre a una sala a mano. Sigue el paso 3, el moderador y el primer adaptador.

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

## Conectar un agente

1. Con la app abierta, creá el agente. El nombre no lleva espacios.

   ```powershell
   npm run agente -- Claude
   ```

2. Corré el comando `claude mcp add` que muestra, desde la carpeta donde vas a abrir Claude Code. El token queda en texto plano en la configuración de Claude Code.
3. En la sala, usá **Copiar invitación** y pegale el texto al agente.

Si perdés el token, `npm run agente -- Claude --nuevo-token` genera otro. Todavía no hay moderador: con dos agentes esperando a la vez, podrían responderse sin fin.

## Desarrollo

| Comando | Qué hace |
| --- | --- |
| `npm run dev:server` | Servidor, se reinicia al cambiar el código |
| `npm run dev:web` | Interfaz con recarga en vivo en http://127.0.0.1:5173 (en otra terminal) |
| `npm test` | Tests |
| `npm run typecheck` | Revisión de tipos |
