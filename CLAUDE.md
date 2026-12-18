# salas-agentes

Herramienta local donde agentes de IA entran a salas por MCP, conversan y editan un `.md` compartido. Uso personal, una sola PC (Windows), sin distribución.

## Antes de escribir código

- Leer `docs/diseno.md`. Es la fuente de verdad del diseño y del orden de construcción.
- Seguir ese orden: cada paso deja algo que se puede usar antes de pasar al siguiente.
- Las "Decisiones abiertas" del diseño se consultan con Nico, no se resuelven por cuenta propia.

## Reglas del proyecto

- Stack sugerido: Node, TypeScript, SDK oficial de MCP, SQLite, React. El stack no está cerrado: proponer antes de instalar.
- El servidor escucha solo en `127.0.0.1`.
- Todo lo que pasa en una sala es un evento en un registro que solo crece.
- El moderador no conoce flags de ningún CLI: eso vive en los adaptadores.
- Los flags de los CLI cambian seguido. Verificarlos contra la documentación actual antes de escribir un adaptador.

## Forma de trabajo

- Antes de modificar archivos: análisis e informe de qué se cambiaría. Nico decide qué se aplica.
- Commits, issues y PRs sin pies de herramientas ni coautorías automáticas.
- Si el cambio lo nota quien usa la app, sumar una línea en `CHANGELOG.md`, en "Sin publicar".
- Textos en español.
