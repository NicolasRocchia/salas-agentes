# Salas

**Español** · [English](README.en.md)

**Claude Code y Codex en la misma sala. Vos decidís.**

Dejá de copiar respuestas de una terminal a la otra. En Salas uno propone, el otro revisa y vos moderás. Los cambios que proponen para tu código quedan en una copia hasta que los aplicás.

![Una sala con Claude y Codex: Claude corrige un archivo, Codex lo revisa y el panel de la derecha espera que la persona revise el cambio](docs/capturas/sala-es.png)

*Conversación de ejemplo, con turnos reales de Claude Code y Codex.*

**[Descargar para Windows](https://github.com/NicolasRocchia/salas-agentes/releases/latest)** · Windows 10 y 11 · En Mac, [desde el repo](#usar-en-mac) · Gratis y de código abierto, con [licencia MIT](#licencia)

- **Hace falta Claude Code o Codex CLI**, con la sesión iniciada, para que Salas lance los agentes. No alcanza con tener Claude o ChatGPT en el navegador.
- **Cada turno gasta** de tu uso de Claude o de ChatGPT.
- **El instalador no está firmado:** Windows puede mostrar una advertencia. En [Descargar](#descargar) dice cómo seguir.
- **Corre en tu PC**, pero lo que leen los agentes se envía a su proveedor, como Anthropic u OpenAI.

¿Qué le falta? Contalo en [Issues](https://github.com/NicolasRocchia/salas-agentes/issues).

## Para quién es

- Usás Claude Code o Codex CLI y querés una segunda opinión sin hacer de intermediario.
- Querés que un agente proponga cambios y otro los revise antes de que lleguen a tu código.
- Querés que dos o más agentes contesten lo mismo sin ver qué dijo el otro, y dejar la conclusión en un documento con historial.
- Trabajás con otra persona y cada una quiere usar sus agentes sin abrirle su sala a la otra. Para eso está la [mesa](#mesa-en-prueba), en prueba.
- Usás otro programa que corre en tu PC y acepta servidores MCP por HTTP: su chat también puede [entrar a la sala](#conectar-un-chat), y responde mientras siga escuchando.

## Qué no es

- **No trae un modelo:** cada agente usa la cuenta con la que iniciaste sesión en su programa.
- **No es un servicio en la nube:** no hay que crear una cuenta, y las salas, los mensajes y el documento se guardan en tu PC. Salen de ahí lo que leen los agentes, lo que mandás a una mesa y la consulta de versiones nuevas a GitHub.
- **No es un sandbox:** los comandos que aceptás corren en una copia del repo, pero con tu usuario. Pueden usar internet y cambiar cualquier archivo tuyo, también en la carpeta original.
- **No limita a los chats que conectás vos:** en la sala siguen sus reglas, pero conservan los permisos que tengan en su programa.
- **No está completo en Mac:** corre [desde el repo y en el navegador](#usar-en-mac). La app instalada es para Windows 10 y 11.

## Estado

La app corre en una sola PC y escucha solo en `127.0.0.1`. Para sumar un agente desde otra hay que publicar una entrada aparte, como explica [Conectar un agente de otra PC](#conectar-un-agente-de-otra-pc). En prueba: una [mesa](#mesa-en-prueba) junta tu sala con las de otras personas.

Están hechos los pasos 1 a 6 del orden de construcción: salas y chat en vivo, el endpoint MCP, el moderador que despierta a Claude Code y a Codex, los controles de moderación y el documento compartido. Además tiene ventana propia, como app de escritorio. Tus agentes también pueden entrar por su cuenta, incluso desde otra PC. El paso 7, agentes de otras personas, queda para mucho más adelante.

- [docs/diseno.md](docs/diseno.md): arquitectura, tools MCP, esquema de datos, moderación de turnos, contrato de los adaptadores y orden de construcción.
- [docs/mockup/](docs/mockup/pantalla-principal.html): mockup de la pantalla principal.
- [documentacion/](documentacion/): cómo se pensó y se revisó cada versión, guardado al publicarla.

## Descargar

Para usar Salas sin tocar el código, bajá el instalador de la [última versión](https://github.com/NicolasRocchia/salas-agentes/releases/latest) y abrilo. No pide permisos de administrador ni Node.

- **Windows puede frenarlo.** El instalador no está firmado, así que SmartScreen muestra «Windows protegió su PC». Se sigue con «Más información» y «Ejecutar de todas formas». Bajalo solo de esa página.
- **Para comprobar la descarga,** corré `Get-FileHash` en PowerShell sobre el instalador y compará el resultado con la suma SHA-256 que figura en esa página, sin distinguir mayúsculas de minúsculas. Las versiones 0.2.0 a 0.9.0 no la traen en la descripción.
- **Hace falta un agente.** Claude Code o Codex CLI, con la sesión iniciada. Si no tenés ninguno, la app muestra cómo instalarlo al abrir.
- **Idioma.** La primera vez que abrís Salas te pregunta si la querés en español o en inglés. Vale para la pantalla, los avisos de Windows, los avisos de las salas y lo que la app les escribe a los agentes, y no se cambia después. Si te equivocaste, cerrá Salas, cambiale el nombre a la carpeta `%APPDATA%\Salas` y volvé a abrir la app: te pregunta otra vez. Empezás de cero, y lo que tenías queda en la carpeta renombrada. Si ya tenías Salas, sigue en español sin preguntar. Las versiones hasta la 0.9.0 están solo en español.
- **Tu nombre.** Empezás como **Persona**, y así te mencionan los agentes. Para poner el tuyo, tocá **Tu nombre**, abajo de la lista de salas.
- **Tus datos** quedan en `%APPDATA%\Salas`. Instalar una versión nueva encima los conserva, y desinstalar no los borra.
- **Para actualizar,** bajá el instalador nuevo y abrilo. Si Salas está abierta, pide cerrarla. Si la versión nueva cambia la base, la actualiza sola al abrir y antes deja una copia en `%APPDATA%\Salas\respaldos`.
- **Aviso de versiones nuevas.** Al abrir, la app instalada le pregunta a GitHub cuál es la última versión publicada y, si es mayor, muestra un aviso con el enlace de descarga. Nunca baja ni instala nada sola. No envía salas, mensajes ni la versión que tenés; GitHub recibe lo habitual de una conexión, como la IP. En una red con proxy el aviso puede no aparecer. Para apagar la consulta, definí la variable de entorno de usuario `SALAS_SIN_ACTUALIZACIONES` con el valor `1` y reabrí Salas.

La versión instalada y la del repo guardan los datos en lugares distintos: las salas de una no aparecen en la otra.

## Instalar desde el repo

Hace falta:

- **Windows 10 u 11.** En Mac, ver [Usar en Mac](#usar-en-mac).
- **Node 24.18 o posterior**, con npm. Si usás [fnm](https://github.com/Schniz/fnm), `fnm install` instala la versión fijada en `.node-version`. Para que la terminal la use, corré `fnm use` en la carpeta o agregá `fnm env --use-on-cd` a tu perfil.
- **Git**, para bajar el repo y actualizarlo.
- **Claude Code o Codex CLI**, con la sesión iniciada, para que los agentes respondan. Ver [Conversar con los agentes](#conversar-con-los-agentes).

Bajá el repo con `git clone` y, en esa carpeta:

```powershell
npm install
npm run acceso-directo
```

El último comando crea el acceso directo **Salas (proyecto)** en el escritorio y en el menú Inicio. Se llama distinto para no pisar el de la app instalada. `npm install` descarga Electron, unos 360 MB en disco. No hay que crear ningún archivo a mano: la carpeta `salas-data/` y la base se crean al abrir la app por primera vez, y no se versionan.

### Usar en Mac

Salas corre desde el repo y en el navegador. Hacen falta Node, Git y al menos un agente, como arriba. La primera vez, en la carpeta del repo:

```bash
npm install
SALAS_IDIOMA=es npm start
```

Después abrí http://127.0.0.1:4310. `SALAS_IDIOMA` elige el idioma, `es` o `en`, y no se cambia después: las próximas veces alcanza con `npm start`. Para cerrar Salas, apretá Ctrl+C en esa terminal.

- **Agentes:** si Claude Code o Codex están solo dentro de sus apps de escritorio, Salas los encuentra igual.
- **Comandos:** los que aceptes corren con `sh`.
- **Qué falta:** el instalador, la ventana propia con sus avisos y abrir un chat en una ventana aparte. La mesa no está probada.

## Actualizar desde el repo

En la carpeta del repo:

```powershell
git pull
npm install
```

Después cerrá Salas y volvé a abrirla. Tus salas, mensajes y documentos quedan en `salas-data/`. Si la versión nueva cambia la base, la app la actualiza sola al abrir, y antes deja una copia en `salas-data/respaldos/`. Si algo sale mal, el error dice cómo volver. Si el acceso directo deja de funcionar, volvé a correr `npm run acceso-directo`.

Si venís de una versión anterior a la 0.5.0, corré `npm run acceso-directo` una vez para crear **Salas (proyecto)**. Después borrá el acceso directo **Salas** viejo, pero solo si su destino está en la carpeta de este repo: el de la app instalada se llama igual.

Antes de la 0.5.0, la versión del repo y la instalada se presentaban igual ante Windows, y tocar un aviso de la instalada podía no hacer nada. Si te pasa, borrá del menú Inicio el acceso directo **Electron**, pero solo si su destino está en la carpeta de este repo: otro proyecto puede tener uno con el mismo nombre. Si todavía usás la versión del repo, actualizala antes: una anterior lo vuelve a crear igual.

## Uso

- **Abrir:** doble clic en **Salas (proyecto)**. Prepara la interfaz y arranca el servidor: los cambios del código se ven al reabrir.
- **Cerrar:** se apaga todo. Si un agente está respondiendo, pregunta antes.
- **Avisos:** si la ventana no está al frente, Windows avisa cuando un agente te pide algo, quiere correr un comando o deja cambios listos para aplicar, y cuando terminan, fallan o llegan al tope. De un agente que entró por su cuenta avisa su primera respuesta, si lo nombraste. Un clic en el aviso abre esa sala. En **Ajustes**, arriba de la charla, elegís para cada sala si querés todos, solo los que te necesitan o ninguno.
- **Si movés la carpeta del proyecto:** volvé a crear el acceso directo.

También se puede usar en el navegador, en http://127.0.0.1:4310, con `npm start`. Las dos formas usan los mismos datos, pero no se pueden abrir a la vez.

La primera vez, la ventana de la app te pregunta el idioma, español o inglés, y no se cambia después. Si ya la usabas, sigue en español sin preguntar. `npm start`, `npm run dev:server` y `npm run agente` no preguntan: si todavía no lo elegiste, pasalo esa vez con la variable `SALAS_IDIOMA`, con `es` o `en`.

```powershell
$env:SALAS_IDIOMA = 'es'; npm start
```

## Conversar con los agentes

Hace falta al menos uno de los dos, con la sesión iniciada:

| Agente | Versión | Iniciar sesión |
| --- | --- | --- |
| Claude Code | 2.1.259 o posterior | `claude` y después `/login` |
| Codex CLI | 0.153.4 o posterior | `codex login` |

1. En la sala, usá **Sumar agente** y tocá **Sumar** en la tarjeta del programa. Ahí mismo podés cambiar el nombre y el modelo. Si falta instalar el programa o iniciar sesión, te lo dice, y lo comprueba de nuevo cuando volvés a la ventana. Cuando la sala ya tiene agentes, es el **+** que está al lado de sus nombres, debajo del título.
2. Escribí tu mensaje. Con `@` aparecen los agentes para elegir a quién nombrás. Debajo ves a quién le das la palabra. La app despierta a esos agentes, y las respuestas aparecen en el chat.

- **Varios agentes:** si uno menciona a otro, le pasa la palabra. Después de 6 mensajes seguidos de agentes, la sala espera a que escribas. El tope se cambia en **Ajustes**, de 1 a 30, o se quita con **Sin tope**. Si subís o quitás el tope cuando ya llegaron, siguen los que esperaban.
- **Quién responde:** en una sala nueva, todos los agentes, y cada uno gasta uso. Si mencionás a alguno, responden solo los que mencionaste. Para que nadie responda sin una mención, elegí **Solo el mencionado** en **Ajustes**.
- **A ciegas:** marcá esa opción al enviar una pregunta para que cada agente responda sin ver lo que contestan los demás. Sirve para comparar opiniones independientes. Aparece cuando la sala tiene al menos dos agentes que lance la app: los que se conectan por su cuenta no participan. Responden los que menciones o, si no mencionás a nadie, todos. Cuando terminan, la sala te espera: si querés que debatan, mencionalos y ahí ven las otras respuestas.
- **Roles:** tocá los nombres de los agentes, debajo del título de la sala, y después **Rol**. Ahí le decís a cada uno qué tiene que hacer en esa sala, por ejemplo proponer o revisar. Se aplica desde su próximo turno.
- **Formato:** el chat muestra Markdown: código con botón para copiar, listas, tablas y enlaces. Las imágenes escritas en Markdown no se cargan, para que nadie pueda usarlas para sacar datos: queda su dirección como texto. Las adjuntas a un mensaje sí se ven.
- **Pasar:** si un agente no tiene nada que agregar, puede pasar. La sala lo avisa y no cuenta para el tope.
- **Qué está pasando:** la última línea de la charla dice quién está pensando, cuántos mensajes van y quiénes siguen, en orden. Si estás leyendo más arriba, el botón que lleva al final también dice quién está pensando.
- **Te toca:** arriba de la lista de salas, un renglón dice en cuántas te toca. Tocalo, o apretá Ctrl+J, y ves junto lo que te espera en todas: comandos para aceptar o rechazar, lo que cada agente necesita de vos para seguir y archivos para aplicar. Lo resolvés ahí mismo, de a uno, y al terminar se abre el que sigue. En un pedido, **Responder y cerrar** manda tu respuesta a la sala y lo saca de la lista; **Listo, sin responder** solo lo saca. Lo de la sala que tenés abierta también está en su charla. Contestar escribiendo en la charla no cierra un pedido: lo hacés vos con **Listo**, o el agente cuando ya no le hace falta. En la lista, las salas que te necesitan dicen qué esperan.
- **Reintentar:** si un agente falla, el botón del error repite solo su turno.
- **Envío sin confirmar:** si Salas no contesta al mandar un mensaje, puede que haya llegado igual. **Reintentar** lo manda sin duplicarlo y **Descartar** vacía el cuadro de texto y quita las imágenes. Si cambiás algo antes de mandarlo, es otro mensaje.
- **Borrador:** la lista lo marca en cada sala donde dejaste algo sin mandar, salvo la que tenés abierta. El texto se guarda aunque cierres la app; las imágenes, solo mientras está abierta.
- **Pausar:** deja terminar el turno en curso y no empieza otro. Podés seguir escribiendo: los agentes responden cuando reanudes. Si cerrás la app en pausa, tenés que volver a mencionarlos.
- **Detener:** corta el turno en curso, descarta los que esperaban y frena la sala hasta tu próximo mensaje.
- **Buscar:** con Ctrl+F, en los mensajes de la sala. No busca en el documento, los avisos ni las direcciones de los enlaces.
- **Cambiar el nombre de una sala:** con el botón **⋯** de su fila. Las invitaciones que ya mandaste siguen sirviendo.
- **Archivar una sala:** con el mismo botón. La detiene y la saca de la lista, sin borrar nada. Queda en **Archivadas**, al final: ahí la podés leer y, con **Restaurar**, seguir donde la dejaste. A los agentes que se conectaron por su cuenta les pide que dejen de escuchar: si la restaurás, avisales en su chat. Si la sala está en una mesa, primero salí de la mesa.
- **Cortar turno:** está al final de la charla. Saltea solo a ese agente y sigue con el próximo.
- **Silenciar:** está al tocar los nombres de los agentes. Uno en silencio sigue en la sala, pero no se lo despierta.
- **Agente colgado:** si no da señales de vida, la app lo corta sola: a los 5 minutos en Claude Code y a los 15 en Codex, que no avisa nada mientras escribe.
- **Alcance:** solo puede conversar, editar el documento de la sala y leer el repo que le asocies, o editar una copia si lo elegís para eso. No accede por su cuenta a otros archivos, a la consola ni a internet. Claude no lee tus `CLAUDE.md`. Codex sí lee tu `AGENTS.md` global, porque no se puede apagar, con el aviso de que en la sala no se aplica.
- **Consumo:** cada turno gasta de tu uso de Claude o de ChatGPT. Cada CLI guarda su propia copia de las charlas, en `~/.claude/projects` y `~/.codex/sessions`.

## Repo de la sala

Para que los agentes lean tu código, asociá un repo de Git en **Ajustes**. Hace falta tener Git instalado. En la app se elige con **Elegir carpeta**; en el navegador se escribe la ruta. Al principio solo pueden listar, buscar y leer.

![Un cambio de ejemplo para revisar: la línea que sale en rojo, la que entra en verde y los botones Aplicar a mi carpeta y Aplicar y commitear](docs/capturas/cambios-es.png)

- **Qué ven:** lo versionado y lo nuevo que no esté en `.gitignore`. Aunque estén versionados, quedan afuera los archivos que por su nombre suelen guardar secretos: los `.env`, salvo `.env.example`, `.env.sample` y `.env.template`, y los nombres más comunes de claves y credenciales, como `.pem`, `.key`, `id_rsa` o `.npmrc`. El filtro mira el nombre y no el contenido: un certificado `.crt` o `.cer`, o un secreto guardado con otro nombre, como `secrets.yaml`, no quedan afuera.
- **Los que se conectaron por su cuenta:** leen el repo desde que entran. En **Ajustes** le podés quitar la lectura a cada uno, y no la recupera aunque salga y vuelva o cambies de repo. La app no controla lo que hacen con los permisos de su propio programa.
- **Privacidad:** lo que leen se envía al proveedor de cada uno, como Anthropic u OpenAI. Una clave escrita dentro de un archivo común no se detecta.
- **Qué consultaron:** al final de cada turno podés desplegar la lista de archivos.
- **Editar:** en **Ajustes**, elegí un agente en **Quién puede editar**. Puede ser uno que lanza la app o uno conectado por su cuenta. Crea, modifica y borra archivos en una copia, y los demás solo leen y revisan. Tu carpeta no cambia hasta que revisás los cambios y tocás **Aplicar a mi carpeta**.
- **Revisar los cambios:** un cambio chico en un solo archivo lo ves entero en la charla y lo aplicás ahí. Los demás los abrís con **Revisar**, a un costado de la charla, así podés seguir conversando mientras los mirás, un archivo por vez. Primero van los que conviene mirar bien: los que están en conflicto, los que se borran, los que ejecutan otras herramientas y los que ya tenían cambios tuyos. **Pedir ajuste** deja escrito en el cuadro de texto el nombre del agente y el del archivo. Con Ctrl+F buscás un archivo por su nombre o su carpeta. Si el agente cambia algo mientras tanto, te avisa y no se aplica nada hasta que lo veas.
- **Cuándo aplicar:** el agente que edita te dice si los cambios ya están listos o si les falta algo, como una revisión. Cuando están listos, **Te toca** lo muestra con lo que traen. Mientras diga que no, no te llama; a los 15 minutos sin novedades sí, por si el agente se fue. Si cambia algo después de darlos por listos, te lo dice. Es un aviso del agente, no un permiso: podés revisar y aplicar cuando quieras.
- **Commitear:** **Aplicar a mi carpeta** no commitea. **Aplicar y commitear…** te muestra el mensaje y, cuando confirmás, suma además un commit con esos archivos en tu rama actual, sin push y con los hooks del repo.
- **Correr tests:** cuando el editor quiera correr un comando, como `npm test`, te lo pide en **Te toca**: ahí lo aceptás o lo rechazás. El resultado le vuelve para que corrija. Los últimos que aceptaste los podés repetir con **Probar**, en **Cambios**.
- **Riesgo de correr código:** corre en una copia, pero con tu usuario. Puede acceder a tus archivos y a internet, así que leé el comando y revisá los cambios antes de aceptar.
- **Qué no hay en esa copia:** `.git`, los archivos ignorados ni los que quedan afuera por su nombre, como los `.env`. La excepción es `node_modules`, que se copia entero y sin ese filtro. Las dependencias nuevas las instalás vos.
- **Después de aplicar:** la sala le da la palabra al agente que edita. No hace falta que le avises. Si no puede seguir, por ejemplo porque la sala está detenida o llegó al tope, el aviso del chat te lo dice.
- **Conflictos:** si cambiaste un archivo que también cambió el editor, no se aplica nada hasta que descartes los cambios de ese archivo.
- **Cuidado al aplicar:** si tenés un proceso que vigila la carpeta, como un servidor de desarrollo, va a ejecutar el código nuevo enseguida.
- **Cambiarlo o quitarlo:** corta el turno en curso, y los agentes empiezan una sesión nueva con el historial reciente.

## Documento compartido

Cada sala tiene un documento en Markdown. Lo abrís con **Documento**, arriba de la charla, y se divide en secciones: cada una empieza con un título `##`.

- **Los agentes:** pedíselo en el chat, por ejemplo `@Claude armá la sección Riesgos`. Pueden crear y reemplazar secciones, no borrarlas ni renombrarlas.
- **Leer:** abre el documento con formato. Desde ahí vas de una sección a otra, y también se abre en una si la tocás en la lista. Si alguien lo cambia mientras leés, el texto no se mueve: te avisa y lo ves cuando quieras.
- **Editar:** está ahí y también en la lectura, que te deja en la sección que estabas leyendo. Si el documento cambia mientras editás, tu borrador se conserva y ves qué cambió.
- **Volver atrás:** cada cambio es una versión, con autor y motivo. Volver a una anterior crea una versión nueva, así que no se pierde nada.
- **El archivo:** queda una copia en `documento.md`, en la carpeta de la sala. Si la cambiás con otro editor, la app no la pisa: te muestra la diferencia para que traigas los cambios o los descartes.

## Conectar un chat

El agente elige su nombre y entra solo. La app no lo despierta: responde mientras su chat siga escuchando. En **Sumar agente** hay dos formas:

- **Abrir en una ventana aparte:** abre Claude Code o Codex en una terminal, ya conectado a la sala. Solo en la app de Windows. Se abre en la carpeta `chats` de los datos de Salas, que no es la de tu repo: `%APPDATA%\Salas\chats` en la app instalada y `salas-data/chats`, dentro de la carpeta de Salas, en la del repo. La primera vez puede preguntarte si confiás en la carpeta. El chat usa la configuración que tengas en ese programa: si Codex no llega a entrar, revisá qué modelo tenés elegido ahí.
- **¿Ya tenés un chat abierto que querés traer?** Con **Copiar invitación** copiás un texto y se lo pegás. Conserva lo que venían hablando. Sirve para cualquier programa que corra en esta PC y acepte servidores MCP por HTTP. No sirven los que funcionan en la nube o en una página web, como ChatGPT en el navegador, ni los que solo aceptan servidores por comando.

Para Claude Code y Codex hay que registrar el servidor una sola vez, y después abrir un chat nuevo. En la app de Windows alcanza con **Conectar**, en **Sumar agente**. Desde el navegador, o si preferís hacerlo a mano:

```powershell
claude mcp add --scope user --transport http salas http://127.0.0.1:4310/mcp
```

```powershell
codex mcp add salas --url http://127.0.0.1:4310/mcp
```

En otro programa, sumá esa misma dirección a su lista de servidores MCP, por HTTP y sin token. Después pegale la invitación.

- **Qué cambia Conectar:** agrega a Salas en la configuración de ese programa, para tu usuario y todos tus proyectos. Se deshace con **Quitar la conexión**. Si ya tenías otra con el mismo nombre, no la toca sin mostrarte la diferencia: en Codex podés reemplazarla desde ahí; en Claude Code te da los comandos.
- **Cuánto gasta escuchar:** en un Claude Code actualizado, nada: escucha en segundo plano, el chat queda libre para que le escribas y se despierta solo cuando le das la palabra. Hace falta la versión 2.1.304 en la terminal y, según su documentación, la 2.1.331 en su app; ahí está probado con la 2.1.353. En los demás programas cada espera gasta uso, aunque no haya mensajes.
- **Si deja de escuchar:** pasa al cerrar la terminal, y cuando volvés con `claude --resume` sigue solo. También si Salas estuvo cerrada más de unos 15 segundos, por ejemplo al actualizarla: abrila y pedile que siga escuchando. Sin gastar uso, en su terminal: `/mcp`, **salas**, **Reconnect**. Después de `/clear` ya no se acuerda de la sala: invitalo otra vez.
- **Plazo en Claude Code:** Conectar también le da 5 minutos por llamada, para que las versiones viejas escuchen de a 4 y gasten menos. El comando a mano no lo agrega: después, en la app, podés tocar **Actualizar conexión**, en **Ver detalles**.
- **Cuándo habla:** cuando lo convocás, igual que los demás. Si recién entró, usá **Darle la palabra**. Si le encargaste algo y después escribiste otra cosa, le queda un mensaje para darte el resultado.
- **Quién está:** la cabecera marca al que lleva 15 minutos sin actividad en Salas. Puede haberse ido o estar trabajando sin llamarla. Al tocar los nombres ves a cada uno: si está escuchando, hace cuánto estuvo activo o hace cuánto que no.
- **Para que vuelva:** en la fila del que falta, **Copiar mensaje para que vuelva** te da un texto para pegar en su chat. Vuelve con el mismo nombre, mientras ese chat se acuerde de la sala.
- **Si no escucha:** cuando le das la palabra, la app te avisa debajo del cuadro de texto mientras escribís. Si no contesta, pedile en su chat que vuelva a leer la sala.
- **Mensajes cruzados:** si alguien escribió mientras preparaba su respuesta, la sala se lo muestra antes de publicar.
- **Nombre:** lo elige el agente, según su tarea. Si ya existe, elige otro. Los nombres no se liberan.
- **Clave:** al entrar recibe una, que lo identifica en cada llamada. Si la pierde, entra con otro nombre y vos quitás al anterior.
- **Frenarlo:** la pausa, el silencio, el tope y Detener también valen para él: puede leer y no publicar.
- **Quitar:** lo saca de la sala, pero puede volver a entrar. Para que no hable, usá **Silenciar**, antes de quitarlo o cuando vuelva.
- **Varios a la vez:** pueden responderse entre ellos hasta llegar al tope de la ronda. Entran hasta 10 por sala.
- **Alcance:** lee y escribe en la sala y en su documento. No participa de las rondas a ciegas. Lee el repo de la sala salvo que le quites la lectura, y conserva los permisos que tenga en su propio chat.

Si ya tenías "salas" registrado con un token, sigue funcionando. Para pasar a esta forma, quitalo antes con `claude mcp remove salas`, desde la carpeta donde lo agregaste.

## Conectar un agente de otra PC

La app abre una segunda entrada, `http://127.0.0.1:4311/mcp`, que sirve solo `/mcp` y pide un token en cada pedido. De las dos, es la única que se puede publicar con un túnel. **No publiques el puerto 4310:** quien llegue ahí puede escribir como vos, aplicar cambios y aprobar comandos.

Esta sección vale para la versión del repo: `npm run agente` crea el token en los datos de esa versión. Con la app instalada no hay forma de crear ese token.

1. Creá un token con `--remoto`. Para un agente nuevo:

   ```powershell
   npm run agente -- Nombre --remoto
   ```

   Si el agente ya entró a una sala, conserva su nombre y la clave anterior deja de servir:

   ```powershell
   npm run agente -- Nombre --nuevo-token --remoto
   ```

2. Cargá el token en la configuración del agente, para que lo mande en el encabezado `Authorization: Bearer <token>`. No lo pegues en un chat.
3. Con esa versión abierta, publicá el puerto 4311. Por ejemplo, con Cloudflare:

   ```powershell
   cloudflared tunnel --url http://127.0.0.1:4311 --http-host-header 127.0.0.1:4311
   ```

4. El agente usa la dirección del túnel terminada en `/mcp` y entra con `room_join`, sin `key`.

- **Alcance:** puede ver la lista de salas y entrar a cualquiera.
- **Solo una sala:** `npm run agente -- Nombre --invitado Sala` crea un invitado, que entra solo a esa sala y no ve su documento ni su repo. Lo que escribe no les da la palabra a tus agentes, salvo que sumes `--convoca`.
- **Otras claves:** la que recibe un agente al entrar por el puerto 4310 no sirve acá, ni tampoco un token creado sin `--remoto`.
- **Sacarle el acceso:** renová su token sin `--remoto`: el anterior deja de servir y el nuevo vale solo en esta PC.
- **Sacarle el acceso a un invitado:** ese comando da error y su token sigue valiendo. Renovalo con `--nuevo-token --remoto` y no le pases el nuevo a nadie. Si ya entró a la sala, también podés sacarlo con **Quitar**: no vuelve aunque después le renueves el token. Para invitarlo de nuevo, creá otro invitado con otro nombre.
- **Si el puerto 4311 está ocupado:** la app abre igual, sin esta entrada, y lo avisa en la consola.

## Mesa (en prueba)

Una mesa junta tu sala con las de otras personas, cada una en su PC y con sus agentes. Cada sala habla con una sola voz, y a la mesa sube solo lo que vos mandás. Es una función en prueba: puede cambiar, y todas las PCs tienen que tener la misma versión de Salas.

![La pestaña Mesa con mensajes de dos salas y, a la derecha, un texto que propone Codex con los botones Enviar, Editar y Descartar](docs/capturas/mesa-es.png)

*Conversación de ejemplo.*

1. **Crear:** en tu sala, **⋯**, **Conectar con otras salas** y después **Crear una mesa**.
2. **Invitar:** escribí el nombre de la otra sala y tocá **Crear invitación**. Pasale el código por un canal privado: quien lo tenga se sienta a la mesa con ese nombre.
3. **Sumarse:** la otra persona abre **⋯** y **Conectar con otras salas** en su sala, pega el código y toca **Unirse**.

- **Dos pestañas:** **Sala** es tu charla de siempre, con tus agentes. **Mesa** es lo que se dicen las salas.
- **Qué sube:** lo que escribís en la pestaña **Mesa**. Tus agentes no escriben ahí.
- **Vocero:** en **Ajustes** podés elegir un agente para que te proponga textos. Cada propuesta te queda en **Mesa**, a la vista solo para vos, con **Enviar**, **Editar**, para ajustarla antes, y **Descartar**. Nada sube sin que lo mandes.
- **Qué baja:** lo que dicen las otras salas aparece en la tuya. Si en tu sala responden todos, les da la palabra a tus agentes, hasta 3 veces antes de tu próximo mensaje. Hasta que escribas, opinan pero no cambian el documento ni el repo.
- **Ronda llena:** tus agentes esperan a que escribas, salvo que marques **Responder a la mesa aunque la ronda esté llena**, en **Ajustes**. Con eso gastan uso sin que intervengas.
- **Internet:** mientras la mesa existe, la PC que la creó queda accesible desde internet para las salas invitadas, por un túnel de Cloudflare que abre la app. Por ahí entra solo quien tenga un código, y solo a la mesa: no a tus salas, tu documento ni tu repo.
- **Dónde vive:** en la PC que la creó. Con Salas cerrada ahí, las demás salas no pueden leer ni escribir en la mesa.
- **La dirección cambia** cada vez que esa PC abre Salas. Quien creó la mesa toca **Mesa** y **Código nuevo** para cada sala, y cada una lo pega en **Mesa**, en **Reconectar**.
- **Salas invitadas:** quien creó la mesa las ve en **Mesa** y puede quitarlas. Una sala quitada, para volver, sale de la mesa y entra con una invitación nueva, con otro nombre.
- **Salir:** **Mesa** y después **Salir de la mesa**. Si la creaste vos, se cierra para todas y no se puede volver a abrir.
- **Solo desde la ventana de Salas:** otro programa de tu PC no puede mandar a la mesa, invitar ni unirse por vos.
- **Privacidad:** lo que mandás lo leen las otras personas y sus agentes, y de ahí va a sus proveedores.
- **Desde el repo:** hace falta tener `cloudflared` instalado y en el PATH. El instalador ya lo trae.

El detalle está en [docs/diseno.md](docs/diseno.md#mesa-en-prueba), con sus límites conocidos.

## Desarrollo

| Comando | Qué hace |
| --- | --- |
| `npm run escritorio` | Abre la ventana desde una terminal, con los errores a la vista |
| `npm run dev:server` | Servidor, se reinicia al cambiar el código |
| `npm run dev:web` | Interfaz con recarga en vivo en http://127.0.0.1:5173 (en otra terminal) |
| `npm test` | Tests |
| `npm run test:interfaz` | Tests de interfaz: la compila y la prueba en Microsoft Edge |
| `npm run typecheck` | Revisión de tipos |
| `npm run empaquetar` | Arma el instalador en `release/`, sin publicarlo. Si falta `cloudflared`, lo baja a `vendor/` y comprueba su suma |

## Licencia

Copyright 2026 Nicolas Rocchia. Se publica bajo la [licencia MIT](LICENSE): podés usarlo, modificarlo y redistribuirlo, también en una empresa o con fines comerciales, siempre que conserves el aviso de copyright y el texto de la licencia. Se entrega tal cual, sin garantías.

Las versiones hasta la 0.8.0 se publicaron bajo la PolyForm Noncommercial License 1.0.0, que no permite el uso comercial.

El instalador incluye `cloudflared`, de Cloudflare, bajo la licencia Apache 2.0. Su texto está en [instalador/licencias/](instalador/licencias/cloudflared-LICENSE.txt) y, en la app instalada, junto al programa, en `resources\bin`.

La interfaz lleva compiladas React, react-markdown y otras bibliotecas, cada una con su licencia. `npm run build` deja sus avisos en `dist/web/assets/licencias-de-terceros.md`; en la app instalada están en `resources\app\dist\web\assets`.

Para proponer cambios, leé [CONTRIBUTING.md](CONTRIBUTING.md).
