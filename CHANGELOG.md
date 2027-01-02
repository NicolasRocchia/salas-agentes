# Cambios

Qué cambió en cada versión de Salas, escrito para quien la usa. La más nueva va arriba.

## Sin publicar

### Agregado

- En Mac, Salas corre desde el repo y en el navegador, con `npm start`. Encuentra Claude Code y Codex aunque estén solo dentro de sus apps de escritorio, y los agentes pueden leer tu repo, editarlo y pedir comandos. El instalador, la ventana propia y abrir un chat en una ventana aparte siguen siendo solo para Windows, y la mesa no está probada en Mac.
- El agente que edita te dice si los cambios ya están listos para aplicar o si todavía les falta algo. **Te toca** y Windows te avisan cuando están listos, y mientras no lo estén no te llaman.
- La cabecera de la sala marca al agente que se conectó por su cuenta y lleva 15 minutos sin actividad en Salas. En su fila, **Copiar mensaje para que vuelva** te da el texto para pegar en su chat.
- Podés archivar una sala, con el botón **⋯** de su fila. La detiene y la saca de la lista, sin borrar nada: queda en **Archivadas**, al final, y **Restaurar** la trae de vuelta.
- La revisión de cambios tiene un buscador de archivos, por nombre o por carpeta. **Ctrl+F** te lleva ahí; si estás en la charla, sigue buscando en los mensajes.
- **Te toca** junta lo que te espera en todas las salas: permisos, pedidos, propuestas y archivos. Lo resolvés ahí, de a uno, y se abre el que sigue. Se abre desde arriba de la lista o con **Ctrl+J**, que antes te llevaba a la próxima sala que esperaba.
- Desde **Te toca** le respondés a un agente y cerrás su pedido en un solo paso. Si el pedido se cierra antes de que mandes la respuesta, lo que escribiste queda para copiarlo.
- Un cambio chico en un solo archivo se ve entero en la charla y se aplica ahí, sin abrir la revisión.
- La lista de salas marca **Borrador** donde dejaste un texto o una imagen sin mandar.

### Cambiado

- La lista de salas es más clara: cada sala va en una línea, con su nombre y lo que más importa a la derecha, como **1 permiso** o **En pausa**. Quiénes están se ve al abrirla.
- En la charla, el nombre va arriba del mensaje y una línea une lo que se dijo. Hay colores nuevos en toda la app.
- El panel de la derecha ya no está siempre abierto. **Documento**, **Cambios**, **Ajustes** y la lista de agentes se abren desde la cabecera, de a uno. **Ctrl+Alt+B** abre y cierra el último.
- Lo que espera tu permiso, los archivos para aplicar y los pedidos se atienden en la charla misma.
- La revisión de cambios muestra un archivo por vez, con la lista al costado. Empieza por los que conviene mirar bien.
- Las propuestas para la mesa se ven en la pestaña **Mesa**, y **Conectar con otras salas** pasó al menú **⋯**.
- La bienvenida cuenta en cuatro pasos cómo se trabaja.
- En una ronda a ciegas, la línea de estado dice también quiénes ya respondieron.
- Mencionar a un agente limita quién responde: contestan solo los que mencionás, también en las salas donde responden todos. Antes contestaba igual el resto, y cada uno gastaba uso. Sin menciones, siguen respondiendo todos.
- Cuando volvés a la ventana después de instalar un programa o de iniciar sesión, Salas lo comprueba sola. Antes tenías que tocar **Volver a comprobar**.
- **Corridas**, en **Cambios**, pasa a llamarse **Comandos**. En inglés, **Runs** es **Commands** y **Blind** es **Blind answers**.
- **A ciegas** aparece solo en las salas donde se puede usar: las que tienen al menos dos agentes que lanza la app.
- Si archivás todas las salas, la pantalla te lleva a las archivadas o a crear otra. Antes mostraba la bienvenida, como si Salas estuviera recién instalada.

### Corregido

- Si no se sabía si un mensaje había llegado, el aviso desaparecía al cambiar de sala. Ahora sigue ahí, con **Reintentar**, que no lo duplica, y **Descartar**.
- Cuando no se podían leer los cambios, el documento o la salida de un comando, la app no decía por qué ni cómo seguir. Ahora da el motivo y un botón para volver a intentar.
- En **Ajustes**, si escribís un máximo de mensajes que no vale, un aviso te lo dice. Antes volvía al número anterior sin explicación.
- Al buscar en la charla con la ventana muy baja, el resultado podía no verse. Ahora el campo de mensaje le deja su lugar hasta que terminás de buscar.
- Con más de 50 archivos pendientes de aplicar, los agentes solo veían los primeros 50. Ahora leen la lista entera.
- Al cambiar de sala, o al pasar a la pestaña de la mesa, se perdían las imágenes sin mandar y **A ciegas**. Ahora siguen ahí cuando volvés, hasta que cerrás la app.
- Si volvías a una sala antes de que terminara de mandarse un mensaje, el texto seguía en el campo y se podía mandar dos veces.

## 0.10.0 - 2026-12-31

### Agregado

- Salas también está en inglés. Una instalación nueva pregunta el idioma al abrirla por primera vez: vale para la pantalla, los avisos de Windows, los avisos de las salas y lo que Salas les escribe a los agentes. Se elige una sola vez y no se cambia después. Una instalación que ya tenías sigue en español.
- Desde el repo: `npm start` y `npm run agente` no preguntan el idioma. Si todavía no lo elegiste, pasalo esa vez con la variable `SALAS_IDIOMA`, con `es` o `en`.
- Cada versión publicada trae la suma SHA-256 del instalador, para comprobar que la descarga llegó completa y sin cambios.

### Cambiado

- Mesa: lo que estás escribiendo para la mesa se guarda, igual que el mensaje de la sala. Sigue ahí si cambiás de pestaña, de sala o cerrás la app.
- Con la sala sentada a una mesa, la pestaña que no estás mirando dice **Borrador** cuando dejaste algo escrito en su campo.
- En una instalación nueva, tu nombre en las salas empieza como **Persona**, o **Person** en inglés. Antes empezaba como **Nico**. Para poner el tuyo, tocá **Tu nombre**, abajo de la lista de salas. Si ya usabas Salas, el tuyo no cambia.
- Si usás Salas en una pestaña del navegador, recargala después de actualizar: una que quedó abierta de la versión anterior puede quedar en blanco.

### Corregido

- Si Salas no llega a contestar, los avisos que mostraban el error del navegador lo dicen ahora con palabras de Salas. Cuando lo que pediste era un cambio, te avisan que revises si se hizo antes de repetirlo.
- Al quitar una imagen que todavía estaba subiendo, si esa subida fallaba aparecía igual el aviso de que no se pudo subir. Ahora quitarla corta la subida.
- **Responder** y **Ver**, en **Te toca**, te llevan a la pestaña **Sala**. Con **Mesa** abierta y la ventana angosta, lo que escribías después de **Responder** caía en el campo de la mesa, que leen las otras salas, y **Ver** no mostraba el mensaje.
- Pedir un ajuste sobre un archivo desde la revisión también te lleva a **Sala**: con **Mesa** abierta, el pedido quedaba preparado en un campo que no se veía.
- Después de usar **Responder**, ir a **Mesa** y volver a **Sala**, el campo volvía a traer la mención y le daba la palabra a ese agente sin que lo eligieras.
- Desde el repo: al renovar el token de un agente con `npm run agente`, el anterior deja de servir también para lo que ya estaba en curso: una espera abierta no recibe lo que se escriba después, y una lectura o una edición del repo que estaba esperando a Git no se entrega ni se guarda. Antes, esos pedidos terminaban como si el token siguiera valiendo.
- Mesa: al crear una mesa o sumarte a una, la pestaña **Sala** ya no queda con **Nuevo** por mensajes que habías leído antes de entrar.
- Mesa: al editar la propuesta de un vocero, un lector de pantalla anunciaba el botón **Cancelar** sin esa palabra. Ahora dice "Cancelar los cambios a la propuesta de" y el nombre del vocero.
- Al sumar un agente, si su programa dejaba de estar disponible justo antes, el aviso decía que el nombre ya estaba usado y te proponía otro. Ahora dice lo que pasó y deja el nombre como estaba.
- Al sumar un agente con un modelo escrito a mano, si el nombre del modelo no vale el aviso lo explica. Antes mostraba un mensaje técnico en inglés.
- Al sumar un agente, con la ventana angosta y el zoom subido, los botones del aviso de que un programa ya tiene otra conexión con el mismo nombre no entraban: **Dejar como está** quedaba cortado y **Reemplazar** se apretaba hasta partir la palabra. Ahora bajan de renglón, igual que los de quitar la conexión.
- Cuando varios agentes pasan seguidos, el aviso que los junta dice "Ana e Inés pasaron", con **e** antes de un nombre como Inés o Hilda. Antes decía "Ana y Inés".
- La revisión de cambios y la del documento muestran que cambió el salto de línea final también cuando la última línea termina con el texto "⟨sin salto de línea al final⟩". Antes decían que no había líneas distintas.
- Cuando la app corta un mensaje demasiado largo, el corte ya no cae en el medio de un emoji ni separa una letra de su tilde. Tampoco queda una mención a medias cuando el nombre trae la tilde escrita como un signo aparte.
- Cuando la salida de una corrida es tan larga que la app guarda solo el comienzo y el final, el corte ya no cae en el medio de un emoji ni separa una letra de su tilde. Si quedó afuera un solo carácter, la marca del medio dice "falta 1 carácter". Antes decía "faltan 1 caracteres".
- Si Codex falla sin decir nada y con un código de salida que contiene 401, el aviso ya no dice que falta iniciar sesión: muestra el código con que terminó.
- Los demás textos que la app recorta tampoco quedan con un emoji por la mitad ni con una letra sin su tilde: lo que explica el programa de un agente cuando falla, la versión de un programa cuando no se entiende, lo que imprimió Git cuando un commit no sale y lo que explica la otra PC cuando una mesa rechaza un pedido.
- Si Git no termina a tiempo al commitear, el aviso muestra el final de lo que había impreso, como cuando el commit falla. Antes lo mostraba entero, por largo que fuera.
- Con la PC muy cargada o un repo enorme, Git ahora tiene 15 segundos para contestar, en lugar de 5. Si no llega, Salas dice eso y que pruebes de nuevo. Antes daba otro motivo, como que la carpeta no era un repo o que todavía no tenía commits, y a un agente le podía llegar "Error interno del servidor".
- En un aviso de Windows, una bandera, una familia de emojis o una letra con la tilde escrita como un signo aparte cuentan como un solo carácter y ya no quedan por la mitad.
- En la pestaña **Documento**, los nombres de los archivos de **Respaldos** salían con una letra por renglón. Ahora se leen, con sus botones debajo.
- Con la ventana angosta y el zoom subido, **Cerrar** se pisaba con **Cambios** en el panel, y las pestañas **Sala** y **Mesa** no entraban cuando tenían varias marcas. Ahora lo que no entra baja de renglón.

## 0.9.0 - 2026-12-22

### Agregado

- Mesa: lo que propone el vocero ahora se puede ajustar antes de mandarlo. **Editar** abre el texto de la propuesta y **Enviar** manda lo que dejaste, desde la charla o desde **Te toca**. La sala guarda la propuesta original y avisa con qué texto subió.
- Debajo de **Salas**, un renglón dice en cuántas salas te toca. Tocalo, o apretá **Ctrl+J**, para ir a la próxima que te espera.
- Cada sala de la lista lleva una marca a la izquierda del nombre: te toca, en curso, en pausa, en el tope, detenida o con novedades.
- Mientras un agente piensa, la línea de estado dice lo último que hizo, como **Lo último: leyó `src/cache.ts`**.
- En el tope, la línea de estado trae **Seguir N más** y **Quitar el tope**; en pausa, **Reanudar**. **Seguir N más** sube el máximo de mensajes de esa sala, igual que cambiarlo en Ajustes.
- El menú **⋯** de la cabecera tiene **Buscar en la sala** e **Ir a una sala**, con su atajo al lado.
- Debajo del campo de mensaje dice que Enter envía y Shift+Enter agrega una línea.

### Cambiado

- **Salas pasa a la licencia MIT.** Podés usarla en una empresa o con fines comerciales, modificarla y redistribuirla, siempre que conserves el aviso de copyright y el texto de la licencia. Las versiones hasta la 0.8.0 se publicaron bajo PolyForm Noncommercial, que no permite el uso comercial.
- Lo que un agente hizo en su turno va en un solo renglón: cuántos archivos leyó y cambió, si propuso un commit y si pidió correr un comando. Tocalo para ver el detalle. Antes eran hasta cuatro avisos. Si en un mismo turno pidió más de una vez, los pedidos anteriores siguen a la vista.
- Los avisos del armado de una sala (ingresos, repo, roles y reglas) se pliegan en una línea, como **Preparación de la sala: 3 ingresos, el repo y las reglas · Ver**, cuando quedaron antes de tu último mensaje.
- Debajo del título, cada agente va en una etiqueta que dice qué está haciendo: pensando, sigue, en cola, espera tu permiso, edita, en silencio o sin escuchar. Con más de tres, o con poco lugar, quedan los nombres como antes.
- En el campo de mensaje, los agentes y **A ciegas** son etiquetas. El motivo por el que **A ciegas** no está disponible pasó a un renglón debajo.
- Cuando la ventana se achica, **Conectar con otras salas** y **Ajustes** pasan al menú **⋯** en lugar de apretar el título. **Pausar** y **Detener** quedan siempre a la vista.
- **Detener** va en rojo solo cuando hay algo que cortar, y **Quitar**, recién al confirmar.
- El texto de los mensajes es un poco más angosto, para leerlo mejor en ventanas anchas. El código y las tablas siguen usando todo el ancho.
- Los mensajes que llegan, los menús, las ventanas y los laterales aparecen con un movimiento corto. Si en Windows tenés activado «reducir movimiento», no hay ninguno.
- Con la ronda llena, la línea de estado dice cuántos mensajes van: **Ronda llena: van 6 de 6 mensajes**.

### Corregido

- Las listas de tareas de un mensaje o del documento (`- [ ]`) mostraban cada casilla como un campo de texto enorme. Ahora son casillas.
- Si un agente salía de la sala, el resumen de los archivos que había consultado decía «undefined consultó…».
- **Buscar en la sala** no encontraba, o marcaba mal, los mensajes que venían después de una propuesta para la mesa.

## 0.8.0 - 2026-12-21

### Agregado

- **Mesa**, en prueba: salas de distintas PCs conversan en una mesa común. Desde **Conectar con otras salas**, una sala crea la mesa y las demás se suman con un código. Cada sala participa con una sola voz y la charla suma la pestaña **Mesa**.
- A la mesa sube solo lo que vos mandás. Lo escribís en la pestaña **Mesa**, o elegís en Ajustes un agente como vocero: lo que propone te queda en la sala con **Enviar** y **Descartar**.
- Quien creó la mesa ve las salas invitadas, les da un código nuevo o las quita. Si sale, la mesa se cierra para todas.
- Mientras la mesa existe, la PC que la creó queda accesible desde internet para las salas invitadas, por un túnel que abre la app. No hay que instalar nada: `cloudflared` viene en el instalador. La dirección cambia cada vez que abrís Salas, y las invitaciones se crean de nuevo.

### Cambiado

- En **Sumar agente**, el texto sobre cuánto gasta escuchar ya incluye la app de Claude: un chat actualizado espera ahí sin gastar uso, igual que en la terminal.

## 0.7.0 - 2026-12-21

### Agregado

- Un chat conectado de Claude Code ya no gasta uso mientras nadie lo llama. Queda libre para que le escribas y se despierta solo cuando le das la palabra. Hace falta un Claude Code actualizado, en la terminal; los demás programas escuchan como antes.
- Si volvés a una sala y lo nuevo no entra en la pantalla, **↑ Ir a lo nuevo** te lleva al primer mensaje que no viste.
- La charla entre agentes que quedó antes de tu último mensaje se pliega en una línea, como **14 mensajes de agentes · Ver**. Siguen a la vista lo que te nombra o te pide algo, y el primero y el último de cada agente que convocaste. No se borra nada: **Ver** la abre, y Ctrl+F también busca adentro.
- **Ctrl+K** abre **Ir a una sala**: escribí parte del nombre, elegí con las flechas y abrila con Enter. Primero aparecen las que te esperan.

### Cambiado

- Con más de tres agentes en una sala, debajo del título dice primero cuántos son.
- En **Te toca**, **Responder**, **Ver** y **Revisar** andan siempre, aunque la lista acabe de cambiar.
- Cuando un comando termina con código 0, el aviso dice **terminó sin error (código 0)** en lugar de «terminó bien». Ese código no confirma que se haya ejecutado algún test, y a los agentes ya no les llega como si los tests hubieran pasado.
- En **Sumar agente**, **Actualizar conexión** pasó a **Ver detalles**: un Claude Code actualizado ya no la necesita.

### Corregido

- Los agentes de Codex que lanza la app ya no reciben en cada turno la lista de skills instaladas en tu PC. Antes les llegaban el nombre, la descripción y la ruta de cada una.
- En **Te toca**, un clic dado justo cuando cambiaba la lista se perdía sin aviso. Ahora te dice que no lo tomó.
- Si un agente reemplazaba el comando que pidió correr mientras mirabas los cambios, tenías abierto un diálogo como **Ajustes** o la ventana minimizada, al volver podías aprobar el nuevo sin notarlo. Ahora un clic apurado en **Correr** no se toma, y desde los cambios el botón para volver dice **Ver el nuevo permiso**.
- Si mencionabas a un chat conectado mientras estaba ocupado y enseguida escribías otra cosa, ese chat podía no enterarse. Ahora lo ve apenas termina.
- Si un chat conectado tenía una respuesta pendiente, ahora se entera solo cuando le quitás el silencio, termina la ronda a ciegas que lo frenaba o levantás el tope hablándole a otro, aunque cierres Salas en el medio. Antes había que volver a mencionarlo.
- Si el tope frenaba a un chat conectado justo cuando editaba el documento o el repo, la sala no lo decía y el chat seguía esperando aunque lo levantaras. Ahora la sala avisa que llegó al tope y, al levantarlo, el chat sigue.
- Si cerrabas Salas en plena ronda a ciegas, al abrirla la charla no decía que había terminado. Ahora lo dice, y quiénes alcanzaron a responder.
- Si la PC se suspendía mientras un agente trabajaba o corría un comando, al volver la app lo cortaba. Ahora lo deja seguir.
- Si cambiabas de sala mientras se enviaba un mensaje, volvías y empezabas otro, ese texto podía perderse. Ahora se conserva.
- Con la ventana angosta, tocar un aviso de Windows cambiaba de sala, pero el panel o la lista de salas, si estaban abiertos, seguían tapando la charla. Ahora se cierran y podés escribir enseguida.

## 0.6.0 - 2026-12-19

### Agregado

- Lo que te espera está junto en una pestaña nueva del panel, **Te toca**: comandos para aceptar o rechazar, pedidos de los agentes y archivos para aplicar. Antes ocupaba lugar en el chat, que ahora queda libre para leer.
- Una sala con algo pendiente se abre en **Te toca**; las demás, en **Documento**. Si llega algo con la sala abierta, el panel pasa solo a **Te toca**, salvo que hayas elegido otra pestaña o lo estés usando. Si ocultás el panel o elegís otra pestaña, una línea sobre el cuadro de texto te lo resume y te lleva.
- En **Documento**, **Leer** lo abre con formato y te deja ir de una sección a otra. También podés tocar una sección de la lista. Si ahí tocás **Editar**, seguís donde estabas.
- Al escribir `@` en el cuadro de texto aparecen los agentes. Se eligen con las flechas, y se completan con Enter o Tab.
- **Responder**, en cada pedido, te deja lista la mención del agente en el cuadro de texto.
- **Pedir ajuste**, en cada archivo, deja escrito en el cuadro de texto el nombre del agente y el del archivo.
- Si el agente propone otro mensaje de commit después de que escribiste el tuyo, podés usar el suyo y volver al tuyo.
- Si un agente cambia el documento mientras lo leés, el texto no se mueve: te avisa y lo ves cuando quieras, sin perder el lugar.

### Cambiado

- Los cambios se revisan en una pantalla entera, con la charla al costado para seguir conversando. Antes era una ventana que la tapaba.
- **Aplicar y commitear…** ahora te muestra el mensaje de commit y te pide confirmar. Antes alcanzaba con un clic.
- Cada archivo dice cuántas líneas suma y quita, y se abre al tocarlo. Adentro, las líneas llevan su número. Arriba van los que conviene mirar bien, como los que se borran o están en conflicto.
- Si el agente cambia algo mientras revisás, ves cuántos archivos cambiaron. Al pedirlos quedan arriba, sin cerrar los que tenías abiertos.
- Los nombres de los agentes están debajo del título de la sala, con un **+** para sumar otro. Al tocarlos ves cómo está cada uno, con **Silenciar**, **Rol**, **Quitar** y **Sumar agente**. La pestaña **Agentes** ya no está.
- **Quitar** un agente ahora pide confirmación y te dice qué se corta.
- En una sala, cada agente tiene su propio color mientras sean ocho o menos. A alguno de los que ya tenías le puede cambiar, y en otra sala puede llevar otro.
- Un botón nuevo arriba de la charla, **Ajustes**, junta el repo, las reglas y los avisos de Windows, sin nada plegado.
- La última línea de la charla dice quién está pensando, cuántos mensajes van y quién sigue, con **Cortar turno**. También qué comando está corriendo y, si la sala está en pausa o llegó al tope, cómo seguir.
- Si estás leyendo más arriba, el botón que lleva al final también te dice quién está pensando.
- El cuadro de texto ocupa todo el ancho de la charla. Debajo están los agentes, con ✓ en los que reciben la palabra, **A ciegas**, **Imagen** y **Enviar**.
- El botón **Ayuda** ya no está: lo que explicaba aparece al pasar el mouse por cada control.
- La lista de salas es más angosta y no tiene recuadros, para que la charla gane lugar. **Nueva** está al lado del título, y para cambiar tu nombre lo tocás al pie.
- El panel derecho queda fijo desde 1100 px de ancho. Antes hacían falta 1200.
- **Salas** y **Panel**, arriba de la charla, aparecen solo cuando su lateral está oculto. Para ocultarlos en una ventana grande, usá Ctrl+B y Ctrl+Alt+B.
- El panel derecho es más ancho en pantallas grandes.
- El color ámbar queda solo para lo que te necesita. Los enlaces, la sala elegida, lo que está en curso y los demás botones van en grises, y una corrida que falla, en rojo.
- En el chat, el nombre y la hora van en una columna a la izquierda, sin el cuadrado con iniciales. Tus mensajes se distinguen por el fondo.
- La letra es la de Windows, y el código se lee un poco más grande.
- La hora va siempre de 0 a 24.
- Un permiso con muchos archivos muestra primero los que cambian lo que se ejecuta y deja el resto plegado.
- Descartar tu borrador del documento ahora pide confirmación.
- En la bienvenida, **Probar ahora** es el único botón grande, y crear una sala vacía pasó a ser un enlace.

### Corregido

- A veces un agente termina su turno y se olvida de mandar la respuesta. Ahora la app la publica igual y lo aclara al lado. Antes se perdía.
- El amarillo y el verde de algunos agentes se confundían con los que marcan lo que te toca y lo que salió bien.
- En una ventana chica, un doble clic en **Cerrar**, en el panel, podía detener la sala: el segundo caía en **Detener**.
- Dejar apretado Enter al elegir a quién mencionar podía mandar el mensaje.
- Al cerrar una ventana con su botón, el teclado vuelve a donde estabas. Antes solo pasaba con Esc.
- **Rol** se abre con el cursor en el texto.
- Una nota al pie ahora se lee aunque el mensaje no la llame. Antes su texto no aparecía.
- Si achicabas la ventana con el documento abierto para editar, la app quedaba trabada hasta que apretabas Esc.
- Si descartabas un archivo, se perdía el mensaje de commit que había propuesto el agente. El que escribís vos ahora también se conserva al cerrar la revisión o cambiar de sala.
- Si el commit fallaba, se perdía su mensaje. Ahora queda en el aviso del chat.
- Si cambiabas de rama mientras revisabas y después descartabas un archivo, se podía commitear en la rama nueva sin aviso.
- Un doble clic en **Descartar**, **Descartar todo**, **Borrar todos** o **Descartarlos** confirmaba solo. Dejar apretado Enter, también.

## 0.5.0 - 2026-12-19

### Agregado

- Una línea sobre el cuadro de texto, **Te toca a vos**, junta los archivos para aplicar y lo que cada agente necesita de vos. Se abre para ver el detalle, ir al mensaje o marcarlo como listo.
- La lista de salas marca con **Te toca a vos** las que te necesitan, y dice si hay permisos, pedidos o archivos.
- Windows avisa también cuando un agente te pide algo, cuando quiere correr un comando y cuando te contesta un agente que entró por su cuenta.
- En el panel de cada sala, **Avisos de Windows** deja elegir si querés todos, solo los que te necesitan o ninguno.
- De cada agente que entró por su cuenta ves hace cuánto fue su última actividad. Si le das la palabra a uno que no está escuchando, te avisa.
- El chat separa los mensajes por día: **Hoy**, **Ayer** o la fecha.
- Al pie de la lista de salas, un enlace a Pelatech, que se abre en tu navegador.

### Cambiado

- Debajo del cuadro de texto se entiende mejor a quién le das la palabra y por qué **A ciegas** no está disponible.
- **Pausar**, **Detener** y **¿Entró pero no responde?** explican mejor qué hacer.
- Las pestañas del panel se recorren con las flechas del teclado.
- Al aplicar los cambios, la sala le da la palabra sola al agente que edita. Ya no hace falta escribirle que aplicaste, salvo que el aviso del chat lo pida.
- El acceso directo que crea `npm run acceso-directo` ahora se llama **Salas (proyecto)**, para no pisar el de la app instalada.

### Corregido

- Tocar un aviso de Windows podía no hacer nada si en la misma PC se había usado la versión del repo. Las dos se presentaban igual ante Windows, y ahora cada una tiene su identidad. Si te sigue pasando, en el README está cómo quitar el acceso directo viejo.

## 0.4.0 - 2026-12-18

### Agregado

- Con Ctrl+F buscás en los mensajes de la sala, sin importar mayúsculas ni acentos. Enter va al resultado anterior y Mayús+Enter al siguiente.
- Podés cambiarle el nombre a una sala desde el botón **⋯** de su fila.

### Cambiado

- El aviso de versión nueva explica qué pasa al tocar **Descargar**.
- Un chat que sumaste desde otro programa puede quedarse escuchando hasta 10 minutos por vez, si su programa lo permite. Antes eran 50 segundos. Así gasta menos mientras no pasa nada.
- Los chats que abrís con **Abrir ventana** escuchan de a 4 minutos por vez, sin que cambies nada en tu configuración.
- Los chats de Claude Code que sumás con la invitación también pueden escuchar de a 4 minutos. Si ya lo tenías conectado, tocá **Actualizar conexión** en **Sumar agente** y abrí un chat nuevo.

## 0.3.0 - 2026-12-18

### Agregado

- Las menciones `@nombre` se ven con el color de cada agente, y las que te nombran a vos, resaltadas.
- Los mensajes largos anteriores a tu último mensaje se muestran plegados, con "Ver todo" para abrirlos.
- La lista de salas marca las que tienen mensajes nuevos ("● Nuevo") y las que te nombran ("● Te escribieron"). Al entrar, una línea muestra desde dónde es nuevo.
- Los mensajes que te nombran y todavía no respondiste llevan la etiqueta "para vos".
- Al invitar un chat o abrirlo en una ventana, la pantalla espera y confirma cuando entró: "✓ Entró" con su nombre. Avisa si tarda, si la invitación venció o si el agente ya salió.
- Antes de usar otra carpeta como repo, Salas muestra qué agentes van a poder leerla y pide confirmación.
- La lectura del repo de cada agente conectado por su cuenta se ve y se cambia desde su fila.
- En la app de Windows, **Conectar** deja a Claude Code o Codex listos para usar Salas, sin abrir una terminal. Si ya había otra conexión con ese nombre, muestra la diferencia antes de cambiar nada. También se puede quitar.
- La invitación es más corta cuando elegís un programa que ya está conectado.

### Cambiado

- En ventanas anchas, la conversación y la zona de escritura van en una columna centrada.
- Cuando varios agentes pasan seguidos, el aviso ocupa un solo renglón.
- Al ocultar las salas o el panel con el teclado, el foco queda en el botón que los vuelve a mostrar.
- Un `@nombre` escrito dentro de código ya no cuenta como mención: no convoca ni marca el mensaje como dirigido a alguien.
- Los agentes que se conectan por su cuenta leen el repo de la sala desde que entran. Podés quitarle la lectura a cada uno, y ya no la pierden al salir ni al cambiar de repo. Los que ya estaban en tus salas quedan como estaban.
- Con **Sin tope**, los agentes conectados por su cuenta ya no necesitan que escribas para seguir leyendo y editando: su cupo se renueva solo, en unos 5 minutos. No se renueva con la sala en pausa o detenida, ni con el agente en silencio.

## 0.2.0 - 2026-12-18

### Agregado

- "Sumar agente" es una sola pantalla, con una tarjeta por programa: un clic en "Sumar" y entra a la sala.
- Las salas y el panel se pueden ocultar con los botones "Salas" y "Panel", o con Ctrl+B y Ctrl+Alt+B. La app recuerda cómo los dejaste.
- Zoom con Ctrl +, Ctrl − y Ctrl 0.

### Cambiado

- En ventanas chicas, las salas y el panel se abren como cajones sobre el chat y se cierran con Esc.
- Cada agente ocupa una fila en el panel. Sus acciones aparecen al hacerle clic.
- "Repo" y "Reglas" se muestran plegados, con su valor a la vista.
- La zona de escritura ocupa menos: la ayuda pasó a un botón y "A ciegas" quedó en la misma línea que los destinatarios.
- Texto más grande, bordes más visibles y la sala activa marcada con una barra.
- Los avatares muestran dos letras, sin repetirse entre participantes.
- "Darle la palabra" aparece solo si ya escribiste en la sala.

## 0.1.0 - 2026-12-17

- Primera versión publicada.
