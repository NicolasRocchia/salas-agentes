# Publicar una versión

Pasos para quien mantiene Salas. Hace falta permiso de escritura en el repo.

1. Subí la versión con `npm version X.Y.Z --no-git-tag-version`, que cambia `package.json` y `package-lock.json`. En `CHANGELOG.md`, cambiá el título "Sin publicar" por `X.Y.Z - fecha`, sin dejar uno vacío: se vuelve a crear con el próximo cambio. Guardá el documento de la sala en `documentacion/X.Y.Z.md`, sin rutas ni datos personales, porque el repo es público, y dejá en la sala solo lo pendiente. Commiteá.
2. Creá el tag `vX.Y.Z` en ese commit y subí las dos cosas: `git push origin main vX.Y.Z`.
3. El tag dispara el workflow [Release](../.github/workflows/release.yml). Comprueba que el tag coincida con `package.json` y que `CHANGELOG.md` tenga los cambios de esa versión, corre el typecheck y los tests, arma el instalador en Windows y crea el release como borrador. El borrador lleva `Salas-Setup-X.Y.Z.exe`, su suma en `Salas-Setup-X.Y.Z.exe.sha256` y los cambios como descripción. Si algo falla antes de crearlo, no hay borrador. Si falla al subir un archivo, puede quedar un borrador incompleto: borralo antes de volver a correr el job.
4. Bajá el instalador del borrador, instalalo encima de la versión anterior y comprobá que abre y que las salas siguen.
5. Publicá el borrador desde GitHub. Recién ahí las versiones instaladas muestran el aviso.

Para armar el instalador en tu PC, sin publicarlo: `npm ci` y después `npm run empaquetar`. Baja `cloudflared` a `vendor/`, si no está, comprueba su suma y deja el instalador en `release/`.

Si el workflow falla y volver a correrlo no lo arregla, el release se puede crear a mano, con los mismos pasos. Parado en el commit del tag y con la carpeta sin cambios pendientes, corré en orden `node instalador/publicacion.ts comprobar vX.Y.Z`, `npm ci`, `npm run typecheck`, `npm test`, `npm run test:interfaz`, `npm run empaquetar` y `node instalador/publicacion.ts describir`, que deja la suma y las notas en `release/`. Si un comando falla, pará ahí: en `release/` puede haber quedado un instalador de antes. Después creá el borrador: `gh release create vX.Y.Z "release/Salas-Setup-X.Y.Z.exe" "release/Salas-Setup-X.Y.Z.exe.sha256" --verify-tag --draft --title "Salas X.Y.Z" --notes-file release/notas.md`.

El aviso compara contra el release marcado como último, sin contar borradores ni versiones previas. No borres los instaladores anteriores: sirven para volver atrás. Si la versión nueva cambió la base, la anterior no la abre: además hay que restaurar la copia de `respaldos`, y se pierde lo hecho después de esa copia.
