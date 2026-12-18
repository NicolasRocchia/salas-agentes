# Contribuir a Salas

Gracias por tu interés.

## Licencia

Salas se publica bajo la **PolyForm Noncommercial License 1.0.0** (ver [LICENSE](LICENSE)). Podés ver el código, usarlo y modificarlo con fines no comerciales:

- **Permitido:** uso personal, de hobby, de estudio o de investigación, y el de organizaciones sin fines de lucro, educativas o públicas.
- **No permitido:** cualquier uso comercial. Eso incluye venderlo, incluirlo en un producto pago, ofrecerlo como servicio pago y **usarlo dentro de una empresa**, aunque sea solo para uso interno.

Si querés usarlo comercialmente, escribí un issue y lo hablamos.

## Acuerdo de contribuidor (CLA)

Para aceptar tu Pull Request necesitamos que firmes el [acuerdo de contribuidor](CLA.md). Cuando abrís el PR, un bot te lo pide, y se firma con un clic. Sin firma no se puede integrar.

En resumen:
- conservás los derechos de tu contribución;
- le otorgás al titular una licencia no exclusiva, que incluye relicenciarla, también comercialmente, y las patentes que la cubran;
- declarás que es tuya o que tenés derecho a enviarla.

Si no estás de acuerdo, no envíes contribuciones. Igual podés abrir issues.

## Cómo contribuir

1. Abrí un issue con el cambio que querés proponer y esperá el OK antes de programar.
2. Hacé un fork y una rama.
3. Antes de enviar, corré:
   ```
   npm run typecheck && npm test
   ```
   Tiene que pasar todo. Si cambiás la interfaz, corré también `npm run build`.
4. Si el cambio lo nota quien usa la app, sumá una línea en `CHANGELOG.md`, en "Sin publicar".
5. Enviá el Pull Request, con un cambio por commit y sus tests.

## Estilo

- Textos de la interfaz, mensajes y documentación en español.
- Commits sin pies de herramientas ni coautorías automáticas.

## Código de conducta

Sé respetuoso. Las discusiones constructivas son bienvenidas.
