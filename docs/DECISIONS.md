# Registro de decisiones

Cada decisión indica el contexto, la opción elegida y su consecuencia. Ante ambigüedades de diseño se eligió la opción más sobria.

## D-01 · Atribución CPAL frente a la regla de "no reutilizar logos"

- **Contexto:** el encargo pide no reutilizar logos ni marcas. El anexo B de la CPAL exige mostrar los logos de ProjectLibre y OpenProj en cada pantalla (ver `AUDIT.md` §1).
- **Decisión** (confirmada por el responsable del fork): el fork tiene **marca propia, Cadence Plan**, con nombre, icono y colores propios, sin textos de la web comercial. Además lleva un **bloque de atribución fijo** arriba a la izquierda de todas las pantallas, junto al menú Archivo: el logo de ProjectLibre (144×31) encima del de OpenProj (104×26), cada uno con el enlace exigido, sobre una tarjeta blanca para que se lean en el sidebar oscuro.
- **Consecuencia:** los logos aparecen solo como atribución obligatoria, nunca como marca del producto. En pantallas estrechas el bloque se mantiene, porque la licencia lo exige en todas las pantallas. Si se quiere quitar, hay que obtener otra licencia de los titulares.

## D-02 · Javalin en lugar de Spring Boot

- **Contexto:** el encargo prefiere Spring Boot salvo que no encaje con el build. El build real es Ant con JARs versionados, sin gestor de dependencias, y el encargo prohíbe añadir Maven solo para esto.
- **Decisión:** **Javalin 6** (Jetty 11 y Jackson). Usa unos 25 JARs fijados con su SHA-1 en `tools/deps.txt`, sin plugins de empaquetado ni escaneo de classpath. Spring Boot necesita su plugin de Maven o Gradle para el fat-jar y el lanzador. Sin eso habría que gestionar a mano más de 60 JARs y la configuración automática, bastante más frágil con Ant.
- **Consecuencia:** el backend es un jar normal con `Class-Path` en el manifiesto (`backend/build/dist`). La lista de dependencias se resolvió una sola vez con Maven fuera del repositorio, y el resultado quedó fijado en `tools/deps.txt`. Maven no forma parte del build.

## D-03 · Ant con wrapper mínimo y dependencias fijadas

- `tools/ant.sh` y `tools/ant.cmd` descargan Ant 1.10.15 (y `ant-junit`, JUnit 4.13.2) a `.tools/` la primera vez, verifican el SHA-1 y lo ejecutan. No hace falta instalar Ant.
- Las nuevas dependencias (Ant, JAXB, Javalin) no se versionan como binarios en el repo: se descargan de Maven Central con suma de comprobación. Los JARs originales de `openproj_contrib/lib` siguen donde estaban.
- Requiere red la primera vez. Para usar un mirror interno: `MAVEN_REPO_URL=...`.

## D-04 · Cambios en el código original: el build y un observador

- Los cambios en `openproj_*` y `projectlibre_*` se limitan a los `build.xml` y `build.properties` (source/target/encoding parametrizados y JAXB en el classpath) y al observador de `Alert.java` (D-13). Ningún algoritmo de planificación se tocó.
- El target sube de 1.5 a **1.8**, el mínimo que aceptan los javac actuales. Ejecutar la app de escritorio requiere ahora Java 8+, cuando antes bastaba Java 5. En Java 11+ hay que añadir JAXB al classpath del escritorio (ver README, Limitaciones).

## D-05 · Arranque headless del motor

- `Engine` replica el arranque del escritorio sin GUI: `setStandAlone(true)`, `setVisible(false)` (sin monitores de progreso), `setBatchMode(true)` (sin diálogos), `Init.initialize()` y una `JobQueue` propia.
- Con `setBatchMode(true)`, las confirmaciones del motor, como mover una tarea antes del inicio del proyecto, se responden con el valor por defecto del modo sin GUI: `okCancel` acepta, `confirm` y `confirmYesNo` responden "No". Desde D-13 la web recibe el texto de cada aviso y de cada respuesta automática.
- `UndoController.undo()` y `redo()` desactivan batch mode al terminar. El backend lo reactiva tras cada undo o redo (`UndoJournal`).
- Todas las llamadas al modelo pasan por un único lock (`Engine.call`), porque el modelo no es thread-safe.

## D-06 · Edición mediante el sistema de campos del motor

- Las ediciones usan los mismos métodos que la hoja de cálculo de escritorio: `NodeModel.setFieldValue`, `replaceImplAndSetFieldValue`, `newNode`, `remove` y `getHierarchy().indent`, con los campos de `configuration.xml`.
- Los textos (duración "5d", predecesoras "3FS+2d", recursos "Ana[50%];Luis", tasas "$25/hora") los parsea el motor con sus formatos. Las fechas viajan como epoch ms y se fijan como valor tipado.
- **Consecuencia:** el cálculo de fechas, la ruta crítica, el costeo y las restricciones (por ejemplo, arrastrar una barra crea la restricción "Iniciar no antes del", igual que en el escritorio) siguen en Java. No se reescribió ningún algoritmo.

## D-07 · API REST que devuelve la instantánea completa

- Cada mutación devuelve el proyecto recalculado entero (`Snapshot`). Es más simple y siempre coherente, porque un cambio puede mover cientos de tareas.
- No se usan WebSockets: ningún caso lo necesita, ya que el recálculo es síncrono y su resultado va en la respuesta.
- Con proyectos muy grandes (miles de tareas) la respuesta crece. Si llega a ser un problema, se pueden enviar diferencias.

## D-08 · Fechas en UTC

- El motor guarda la hora de pared como GMT. La web formatea todo con `timeZone: 'UTC'`. Así una tarea que empieza "08:00" se ve en el día correcto en cualquier zona horaria.

## D-09 · Frontend sin librerías de UI ni de Gantt

- React 18 y Vite 5, sin bibliotecas de componentes. El Gantt, la virtualización y el histograma están hechos en SVG y TypeScript propios, así que no hay licencias comerciales.
- Virtualización con altura de fila fija (32 px) y scroll vertical sincronizado entre la tabla y el Gantt.

## D-10 · Accesibilidad y zoom

- Los anchos de columna van en `rem` y la cabecera de la tabla permite dos líneas.
- Con poco ancho o poco alto (150–200 % de zoom), la página pasa a scroll vertical, el área de trabajo conserva una altura mínima y el sidebar se vuelve una barra horizontal.
- Los valores largos de las celdas terminan en "…" y muestran el texto completo en el tooltip (`title`). La celda se puede editar o se puede hacer scroll horizontal en la tabla. Es la opción sobria frente a filas de altura variable, que romperían la alineación con el Gantt.

## D-11 · Secciones sin soporte en el motor

- **Riesgo**, **Mi trabajo** y **Mi equipo** empezaron como avisos de "no disponible": el motor no modela riesgos, y no hay usuarios ni servidor de recursos compartidos. Desde D-36 funcionan con datos reales del plan, sin inventar nada.
- **Cartera** lista los proyectos abiertos, la carpeta `projects/` y los ejemplos incluidos.

## D-12 · Seguridad y red

- Por defecto escucha solo en `127.0.0.1`. Sin base de datos, sin telemetría, sin llamadas externas. **Excepción:** las integraciones con Jira (D-26) y el asistente (D-27), que el usuario activa a mano. Mientras no se configuran no hacen ninguna petición.
- Los nombres de archivo de la API se reducen a su nombre base y se resuelven dentro de `projects/`, para evitar path traversal.
- Los ejemplos se copian a `projects/` antes de abrirse y nunca se sobrescriben.

## D-13 · Avisos del motor hacia la web (primer cambio en un `.java` del core)

- **Contexto:** en batch mode, `Alert.warn(Object)` y `Alert.error(Object)` no hacen nada y las confirmaciones se responden en silencio. Avisos útiles (dependencia circular entre proyectos, duración fija, inicio antes del proyecto…) se perdían. Capturarlos desde fuera exigía trucos frágiles: leer stdout o sombrear la clase en el classpath.
- **Decisión:** añadir a `com.projity.util.Alert` un `Observer` opcional (unas 30 líneas). Se llama solo cuando el aviso **no** se muestra como diálogo. En el escritorio nadie lo registra, así que su comportamiento no cambia. No toca ningún algoritmo.
- **Uso:** `Engine` registra el observador y acumula los mensajes de cada llamada. Viajan en `Snapshot.messages`, o se añaden al texto del error si la operación falla. La web los muestra como aviso. Si fue una confirmación aceptada sola, ofrece Ctrl+Z.
- Algunos textos de las traducciones originales traen errores de codificación: por ejemplo, `client_es.properties` tiene `ø` en lugar de `¿`. Se muestran tal cual, igual que en el escritorio.

## D-14 · Deshacer/rehacer

- Cada acción web (`Ops.mutate`) agrupa sus ediciones con `beginUpdate`/`endUpdate` de los `UndoController` del proyecto y del pool de recursos, que en el escritorio son dos pilas separadas. `UndoJournal` registra qué pilas tocó cada acción, para que un Ctrl+Z la revierta entera.
- Las ediciones por texto (`Field.setText`) no generan undo por sí solas. El backend publica el mismo `ModelFieldEdit` que genera `NodeModel.setFieldValue`, con el valor anterior y el nuevo ya parseados por el motor.
- Abrir o crear un proyecto limpia el historial. Una edición nueva vacía la pila de rehacer. Límite: 100 pasos.

## D-15 · Una instancia por proyecto

- `Project.equals` compara **por nombre** y el portfolio rechaza un segundo proyecto "igual": en el escritorio pregunta "el proyecto ya existe". Sin GUI, la respuesta "No" dejaba una instancia huérfana que no se podía guardar ni cerrar.
- La web numera los proyectos nuevos ("Nuevo proyecto 2"), rechaza renombrar con un nombre ya abierto, reutiliza el proyecto si se vuelve a abrir el mismo archivo y da un error claro si se abre el mismo proyecto desde otro archivo. Cerrar un proyecto es ahora síncrono, porque el escritorio lo hace con un job asíncrono.

## D-16 · Calendarios

- **Dónde:** se añadió una sección **Calendarios** al sidebar. No estaba en la captura de referencia, pero no encajaba en Proyecto ni en Recursos sin recargarlas. Es la opción más sobria: una vista propia con la lista a la izquierda y el editor a la derecha.
- **Cómo:** se sigue el diálogo "Cambiar calendario laboral" del escritorio. Se edita una copia (`makeScratchCopy`), se publica un `CalendarEdit` para deshacer y se aplica con `assignCalendar` + `saveAndUpdate`. El calendario del proyecto y la base de un recurso se cambian con `Field.baseCalendar`, como en los formularios de información.
- **Hallazgos del motor** (se resolvieron desde el backend, sin tocar el core):
  - Muchos calendarios comparten `uniqueId = -1`, así que la web usa claves por identidad del objeto (`c1`, `c2`…) para los calendarios base y `r<uid>` para los de recurso.
  - Al cargar un `.pod`, los calendarios de recurso quedan registrados como "base" (derivan de un "default base" oculto), y el calendario del proyecto puede tener un gemelo con el mismo nombre en la lista base. La web lista los de recurso aparte y oculta el gemelo. El diálogo de escritorio tiene la misma rareza.
  - `saveAndUpdate` solo reprograma a los usuarios registrados en el calendario, y ese registro está vacío para calendarios cargados de un `.pod`. Tras cada cambio de calendario (y tras deshacer o rehacer), el backend invalida el proyecto y los recursos con `invalidateCalendar()` y lanza `fireUpdateEvent`, que son los mismos métodos que usa `saveAndUpdate`.
  - `getExceptionDays()` devuelve una caché que no se refresca al quitar excepciones. Cada día se contrasta con `CalendarService.getDay(...).isModified()`. El motor guarda una excepción por día y la web agrupa los días consecutivos con el mismo horario.
- **Alcance:** los calendarios base son globales al proceso (`CalendarService`), así que editar uno afecta a todos los proyectos abiertos que lo usan, como en el escritorio.

## D-17 · Filtros y agrupación

- **Qué se ofrece:** los filtros y agrupaciones de usuario que `view.xml` define para el Gantt (`Filters.user`, `Groupers.user`), con su nombre localizado y sus opciones (`showEmptySummaries`, `showSummary`) leídos del `TransformList` del motor. Se excluyen "Mis tareas" (necesita servidor y usuario) y "Rango de fechas" (necesita parámetros).
- **Hallazgo:** el motor compila esas fórmulas en tiempo de ejecución con el Groovy 1.0 (2007) y el ASM 2.2 que incluye `openproj-script.jar`. En Java 8+ falla: los filtros dan "invalid formula text" y las agrupaciones dan `VerifyError` por los métodos por defecto de `Comparator`. Es de esperar que el escritorio sufra lo mismo en un JVM moderno. No se comprobó en su GUI.
- **Decisión:** no actualizar Groovy, porque es una dependencia del core con riesgo para todo el escritorio. Cada fórmula se transcribe 1:1 a Java en `Views.java`, llamando a los mismos métodos del motor (`isCritical`, `isSlipped`, `getBaselineCost`, `isStartingWithinOneWeek`, `Duration.isEstimated`…). Los nombres de grupo que el motor tenía fijos en inglés ("Critical", "Complete") se muestran en español.
- **En la vista:** el backend devuelve qué tareas cumplen el filtro y los grupos en el orden del motor. El frontend compone eso con la búsqueda de texto y el filtro por recurso (lógica de presentación, no de planificación) y conserva la jerarquía: los antecesores de una coincidencia se muestran atenuados. Con agrupación, los botones de sangría se desactivan.

## D-18 · Redistribución de recursos

- **Hallazgo:** ProjectLibre 1.6.2 **no trae redistribución automática**. `GraphicManager.LevelResourcesAction` llama a `DocumentFrame.doLevelResourcesDialog()`, cuyo cuerpo está comentado. El motor sí programa un **retraso de redistribución** por tarea (`Task.levelingDelay`, que `TaskSchedule` suma al inicio temprano) y por asignación, y lo guarda en el `.pod` y en MSPDI.
- **Decisión:** se expone lo que el motor ya hace. El retraso por tarea se edita con `Field.levelingDelay` (con deshacer), "Quitar redistribución" lo pone a cero en todas las tareas, y hay un informe de sobreasignación. El informe compara, día a día, el trabajo programado (`ResourceImpl.work`) con la capacidad (calendario × unidades máximas), igual que el histograma y que la vista de uso del escritorio. Es una comparación, no un cálculo de planificación.
- **Pendiente de decisión:** una redistribución automática (calcular los retrasos para eliminar sobreasignaciones) sería un **algoritmo de planificación nuevo**, que no existe en el original. Las reglas del proyecto piden detenerse y consultar antes de añadirlo.
- **Estado:** se aprobó añadirla y está implementada (D-24).

## D-19 · Verificación en la ventana real del escritorio

- **Cómo:** el objetivo Ant `desktop-check` arranca `com.projity.main.Main` con el archivo, por la misma ruta que Archivo > Abrir (`StartupFactory` → `GraphicManager.loadLocalDocument`). Después lee el proyecto de la ventana abierta y lo compara con el snapshot del backend web. Las imágenes se generan pintando solo el panel de la aplicación (`printAll`), sin capturar la pantalla del usuario. El harness usa solo el classpath del escritorio, sin clases web.
- **Hallazgos corregidos en el backend** (sin tocar el core):
  - Tras cambiar un calendario, las tareas con demora quedaban con fechas viejas en la web hasta reabrir el archivo. Ahora cada cambio de calendario invalida proyecto, recursos y tareas y lanza un recálculo completo.
  - Una tasa escrita como número sin unidad ("30") se guardaba sin unidad de tiempo y el costo salía disparatado. Ahora se le añade la unidad de la preferencia del motor "tasa introducida en" (`ScheduleOption.getRateEnteredIn`).
- **Diferencia explicada:** el % completado de algunos resúmenes difiere porque la GUI del escritorio inserta nodos de asignación en el esquema de tareas y el resumen los cuenta. Es una diferencia de presentación del escritorio, no del archivo, y el informe la marca como INFO.

## D-20 · Información del proyecto y mover tareas

- **Inicio, responsable, notas, fecha de estado:** se editan con los mismos `Field` que el diálogo "Información del proyecto" del escritorio (`Field.startDate`, `manager`, `notes`, `statusDate`). Cada cambio publica un `FieldEdit` en el undo del proyecto. El nombre sigue siendo único (D-15).
- **Mover:** `NodeModel.move` pierde las dependencias de las tareas movidas. Cortar y pegar del motor (`cut` + `paste`, Edición > Cortar/Pegar en el escritorio) sí las conserva, así que el backend mueve así. Consecuencia: las tareas movidas reciben un `uid` nuevo. Para que la selección no se pierda, el snapshot devuelve `focus` con las tareas que hay que seleccionar.
- Se respeta el orden del esquema y se descartan las descendientes de tareas ya seleccionadas. No se puede mover una tarea dentro de su propia rama. Las flechas mueven entre hermanas, y arrastrar permite antes, después o "dentro" (como última hija de un resumen). Con agrupación no se mueve, porque la estructura EDT no se ve.

## D-21 · Recursos y vínculos sin sintaxis escrita

- El selector de recursos y el diálogo de vínculo **no tienen lógica propia de asignación ni de dependencias**. Componen el mismo texto que el usuario escribiría en las columnas "Nombres de recursos" (`Ana[50%];Luis`) y "Predecesoras" (`7;8SS+2 days`) y lo envían por `Field.setText`, así que el motor lo interpreta igual que en el escritorio (unidades, esfuerzo fijo, validación de ciclos).
- Arrastrar para vincular crea Fin → Comienzo sin demora, el tipo por defecto del motor. Es la opción más sobria: el tipo y la demora se editan después.

## D-22 · Protección del trabajo

- **Indicador de cambios:** la marca de modificado del motor quedaba activa al abrir. El backend lleva un contador de cambios por proyecto: lo suben las acciones, deshacer y rehacer, y lo pone a cero "Guardar" en `.pod`. Descargar o exportar no cuenta como guardar.
- **Autoguardado:** la opción más sobria es **no tocar nunca el archivo del usuario**. Las copias se escriben aparte (`projects/.recuperacion/`) con la misma ruta de guardado del motor, a un temporal y con movimiento atómico, y solo si hubo cambios desde la última copia. Guardar o cerrar borra la copia, y al detener el backend se escribe una última.
- **Recuperar** abre la copia como un archivo nuevo, `Nombre (recuperado).pod`, sin sobrescribir el original. La Cartera no ofrece copias de proyectos que siguen abiertos.
- Cerrar un proyecto con cambios pregunta (guardar y cerrar / cerrar sin guardar / cancelar), y el navegador avisa al cerrar la pestaña.
- Una acción que falla a medias se revierte entera con el propio undo (`UndoJournal`), para no dejar el proyecto en un estado intermedio.

## D-23 · Rediseño visual

- **Por qué:** la primera interfaz (barra lateral azul marino, azul saturado, iconos hechos con caracteres ↶ ⇤ ▾ ⚠) se veía genérica. El rediseño cambia solo estilos e iconos: ninguna función, atajo ni texto de ayuda se quitó.
- **Sistema:** superficies neutras cálidas y un único acento verde azulado (teal). Las vistas usan un control segmentado, las tablas tienen líneas de rejilla suaves y los diálogos y menús, sombras discretas. Los temas claro y oscuro usan los mismos tokens CSS. Se respetan `prefers-reduced-motion` y los contrastes de texto AA.
- **Tipografía:** las fuentes del sistema (Segoe UI Variable en Windows, SF Pro en macOS). No se cargan fuentes web, porque la app no hace peticiones externas (D-12).
- **Iconos:** SVG en línea dibujados para el proyecto (`web/src/icons.tsx`), sin paquete ni CDN. Son decorativos: el nombre accesible lo lleva el botón.
- Los logos de ProjectLibre y OpenProj conservan su tarjeta blanca en ambos temas (CPAL, D-01).

## D-24 · Redistribución automática

- **Qué hace** (`Leveling.level`, `POST /api/projects/{id}/leveling`): es el orden habitual del "Redistribuir ahora" de MS Project, aplicado día a día. Borra los retrasos de redistribución anteriores y busca el primer día en que un recurso de trabajo supera su capacidad (la misma comparación que el informe de D-18). Entre las tareas con trabajo de ese recurso ese día, conserva la de mayor precedencia: empezada, más prioridad, inicio más temprano, menos holgura, menor número. Retrasa la última que se pueda mover y repite desde ese día.
- **Solo escribe retrasos de redistribución** (`Field.levelingDelay`, en días transcurridos). Las fechas las sigue calculando el motor, así que el resultado se guarda en el `.pod`, lo entiende el escritorio y se borra con "Quitar redistribución".
- **No mueve:** tareas empezadas, tareas que adelantarían a otras implicadas a través de sus vínculos (incluidos los de sus resúmenes) ni tareas sujetas por una restricción. Un día que retrasar no resuelve (una sola tarea supera la capacidad) se informa y no se fuerza. Hay límites de seguridad: 5000 pasos, 60 s y nunca más de un año más allá del plan.
- **Resultado visible:** un aviso con cuántas tareas se retrasaron y el fin anterior y el nuevo. Todo es un único paso de deshacer.
- **Alcance:** es una heurística voraz, no un optimizador. No divide tareas ni cambia unidades ni asignaciones.

## D-25 · Escenarios

- **Qué es:** una copia del plan abierta como un segundo proyecto. Se escribe y se vuelve a leer con el propio importador `.pod` del motor, así que se programa exactamente igual que el original. Como el importador renumera los identificadores únicos, cada tarea y cada recurso de la copia recuerdan su par en el plan base (por orden en el esquema). Eso permite compararlos.
- **Cambios de recursos al crearlo:** capacidad, reasignar a otro recurso o quitarlo. Reasignar reescribe la columna "Nombres de recursos" de cada tarea, igual que lo haría un usuario. Opcionalmente se redistribuye (D-24).
- **Comparar:** fin del proyecto, costo, trabajo, tareas nuevas, quitadas o con otro fin y recursos. Las cifras son las que calcula el motor en cada proyecto.
- **Adoptar** convierte la copia en el plan: toma su nombre y su archivo, y el plan base se cierra. **Descartar** cierra la copia. Ninguna de las dos escribe en disco hasta "Guardar".
- **Límite:** una tarea movida dentro del escenario aparece como quitada y nueva, porque mover es cortar y pegar (D-20).

## D-26 · Jira, solo lectura

- **Alcance:** Jira Data Center / Server con token de acceso personal (`Authorization: Bearer`, API REST v2). `JiraClient` **solo envía GET**: `/myself` para probar la conexión y `/search` para las consultas JQL, paginadas y con un máximo de 500. Cadence Plan nunca crea ni modifica incidencias. Escribir en Jira exigiría una decisión nueva y explícita.
- **Correspondencia:** una incidencia es una tarea llamada `CLAVE · resumen`. Importar otra vez actualiza esas tareas en lugar de duplicarlas. La estimación original (o la restante) pasa a duración en horas enteras (mínimo 1). El responsable es el recurso: «Apellido, Nombre» pasa a «Nombre Apellido», y se crea si falta y el usuario lo marca. La fecha de vencimiento pasa a fecha límite (17:00) y "is blocked by" a vínculo Fin → Comienzo. La URL de la incidencia va en las notas. Las tareas nuevas van bajo una tarea resumen (por defecto "Jira").
- **Vista previa:** antes de importar, cada incidencia dice qué haría en el plan (nueva, actualiza o sin cambios, con el detalle). Toda la importación es **un solo paso de deshacer**.
- **Red:** `HttpClient` con el proxy del sistema (`java.net.useSystemProxies`) y los certificados raíz de Java más los de Windows, para los certificados corporativos. Los errores (401, 403, 404, TLS, conexión) se explican en español y nunca incluyen el token.
- **Límites:** no hay jerarquía de épicas ni puntos de historia. Las estimaciones se redondean a horas enteras. Los proxies con PAC no se admiten.

## D-27 · Asistente de planificación

- **Modelo:** cualquier endpoint compatible con OpenAI `/chat/completions` con llamadas a herramientas (por ejemplo los modelos de GitHub Enterprise con un token personal). Se configuran dirección base, token y modelo, con botón "Probar conexión".
- **Qué puede hacer el modelo:** solo las acciones de la app, como herramientas: leer el plan, crear, cambiar o quitar tareas, crear o cambiar recursos y redistribuir. Escribe lo mismo que escribiría un usuario (duración, recursos, predecesoras, "no empezar antes de", fecha límite) y **el motor calcula todas las fechas**. Tareas y recursos se nombran con referencias estables (`T<uid>`, `N1`…, `R<uid>`, `RN1`…), porque los números de fila cambian con cada inserción. Una llamada que falla se revierte entera y se le explica al modelo para que corrija.
- **Validación antes de aceptar:** el modelo trabaja sobre un escenario (D-25). El panel lista lo que cambia, y la comparación y el Gantt muestran el resultado. Los mensajes siguientes ajustan la misma propuesta. **Aplicar al plan** repite las mismas llamadas, en orden, sobre el plan, en **un único paso de deshacer** ("Asistente (n cambios)"). No se usa "Adoptar", que cerraría el plan y perdería su historial. Si el plan o la propuesta se editaron a mano entretanto, aplicar se rechaza: lo aplicado no coincidiría con lo que se vio. **Descartar** cierra la copia.
- **Qué sale del equipo:** al usar el asistente se envían al modelo los nombres, fechas, duraciones, dependencias y recursos del plan abierto, además de lo que escribe el usuario. Nada más, y solo mientras el asistente esté configurado.
- **Límites:** la calidad depende del modelo. Hay como máximo 16 rondas de herramientas por mensaje y se listan 400 tareas por lectura (más con `from`). La conversación vive en memoria y se pierde al reiniciar el backend. En una propuesta, deshacer y rehacer se desactivan: los ajustes se piden al asistente.

### Tokens

- Se guardan en `~/.cadence-plan/settings.json` (o donde indique `--settings` / `CADENCE_SETTINGS`), **fuera del proyecto y del repositorio**. La escritura es atómica y, donde el sistema lo permite, con permisos solo para el usuario. `.gitignore` excluye además `settings.json`, `.cadence-plan/`, `*.token` y `.env*` por si acaso.
- El navegador nunca recibe un token: `GET /api/settings` solo dice `hasToken`. Para cambiarlo se escribe uno nuevo, y para borrarlo se usa "Quitar token".

## D-28 · Deshacer en vínculos, asignaciones e inserciones

- **Vínculos y asignaciones escritos en una celda:** el motor registraba su propia edición por cada vínculo o asignación. Deshacer las volvía a escribir con el gestor de deshacer ocupado, lo que rompía el paso (`CannotUndoException`). Cambiar el tipo o la demora de un vínculo no registraba nada. `TextFieldEdit` se publica antes de escribir el texto y absorbe las ediciones del motor, así queda una sola edición. Deshacer y rehacer vuelven a escribir el texto anterior o el nuevo con las pilas silenciadas. Los vínculos y asignaciones los sigue creando el motor a partir del texto.
- **Insertar al final:** `NodeModel.newNode` registra "añadir al final" (`-1`) cuando la fila va después del último hijo, y el motor añade luego sus filas en blanco sin registrarlas. Al rehacer, la fila iba después de las filas en blanco y el siguiente deshacer no la encontraba (`IndexOutOfBounds -1`). Ahora las filas nuevas se crean en un índice explícito, antes de las filas en blanco, con el `NodeModel.add` público. No se cambia ningún archivo del core.

## D-29 · Calendarios de un .pod importado

- **Síntoma:** al editar el calendario de un .pod importado no cambiaban ni el Gantt ni el plan.
- **Causa 1, recursos con la semana interna:** las tareas con recursos se programan con el calendario de cada recurso. Muchos .pod, entre ellos los de ejemplo, basan esos calendarios en «default base», la semana interna del motor (lunes a viernes, 8–12 y 13–17). Esa semana no está en la lista de calendarios y no se puede editar, así que los cambios en el calendario del proyecto solo movían las tareas sin recursos.
- **Solución a la causa 1:** la vista Calendarios lo dice. En el calendario del proyecto aparece un aviso con los recursos afectados y el botón "Basar esos recursos en «…»", que se aplica en un solo paso de deshacer y conserva las excepciones (vacaciones) de cada recurso. Cada recurso con la semana interna también lo indica en su propio calendario. No se rebasan los recursos al abrir el archivo: eso cambiaría las fechas de un plan sin que el usuario lo pida.
- **Causa 2, error del motor:** un calendario derivado (el de un recurso) guarda en caché la semana de su calendario base la primera vez que se usa. El código del motor que vaciaba esa caché al cambiar la base está comentado (`CalendarService.invalidate`), así que un recurso basado en el calendario del proyecto también seguía con la semana anterior.
- **Solución a la causa 2:** `Calendars.refresh` vacía esas cachés (`WorkingCalendar.notifyChanged`, un método público) antes del recálculo completo. No se cambia ningún archivo del core.
- **Deshacer el calendario base de un recurso:** la edición de campo del motor lee «default base» como "sin base", así que deshacer dejaba puesta la base nueva. Ahora cambiar la base registra su propio paso de deshacer con el calendario real.
- **Lista de calendarios:** el motor registra los calendarios de los recursos en la lista global de calendarios base. Por eso los recursos de otros proyectos abiertos, o ya cerrados, aparecían como calendarios base para elegir. Ahora se excluyen de la lista y de la elección de base, y al cerrar un proyecto se quitan de la lista global si ningún otro proyecto abierto los usa. "Usado por" cuenta el proyecto, los recursos basados en el calendario y las tareas que lo tienen como calendario propio.

## D-30 · Esfuerzo junto a la duración

- **Qué:** un chip "Esfuerzo" en la tabla con trabajo, duración, dedicación (trabajo dividido entre el tiempo laborable de la tarea), tipo de tarea y "condicionada por el esfuerzo". La API acepta `work` (texto del motor, por ejemplo `120h`; un número solo se toma como horas), `taskType` (0 unidades fijas, 1 duración fija, 2 trabajo fijo) y `effortDriven`.
- **Cálculo:** lo hace el motor con sus campos (`Field.work`, `Field.taskType`, `Field.effortDriven`), igual que el formulario de tarea del escritorio. Por ejemplo, con unidades fijas, más trabajo alarga la tarea, y con duración fija cambian las unidades. Cada cambio es un paso que se puede deshacer.
- **Tareas sin recursos:** no tienen trabajo que repartir, así que la celda no se edita y explica por qué. El trabajo por recurso se ve en el chip "Uso".

## D-31 · Exportar a PDF con la impresora del navegador

- **Qué:** Archivo > Exportar a PDF… abre una vista previa del informe con opciones a la izquierda. El informe tiene cabecera con atribución, cifras clave, cronograma simplificado, hitos y plan detallado. "Guardar como PDF" llama a `window.print()`. La hoja se fija con `@page` (A4, A3 o Carta, apaisado) y solo se imprime el informe.
- **Por qué así:** el PDF sale vectorial, con las fuentes y los acentos bien, la cabecera de las tablas se repite en cada página y no hay que añadir dependencias (Java o npm) ni enviar datos fuera del equipo. Generar el PDF a mano exigiría paginar y medir texto por nuestra cuenta. La librería iText del repositorio original es la 1.3, demasiado antigua para añadirla al backend.
- **Coste:** no es una descarga directa. Hay que elegir «Guardar como PDF» (o «Microsoft Print to PDF») en el diálogo de impresión, y el navegador lo recuerda. El nombre sugerido es "<proyecto> - plan <fecha>".
- **Cronograma simplificado:** "Solo fases" muestra el primer nivel. Si el plan entero cuelga de una única tarea resumen, como en muchos archivos de MS Project, muestra el nivel siguiente. Los hitos se incluyen siempre, salvo que se desmarque la opción. La escala es por semanas, meses o trimestres según la duración.

## D-32 · Panel de seguimiento

- **Qué:** sección "Seguimiento" en la barra lateral, con todo calculado a la fecha de estado del proyecto. Si no se ha fijado, el motor usa el final de hoy. Se cambia desde el propio panel y se puede deshacer.
- **Datos del motor:** `GET /api/projects/{id}/tracking` devuelve el trabajo acumulado por periodo del plan actual (`Project.work`), de la línea base (`baselineWork`) y real hasta la fecha de estado (`actualWork`), además del valor ganado del motor (`bcws`, `bcwp`, `acwp`). Los puntos son semanales, o de varias semanas si el plan es largo (máximo 90).
- **Avance e índice de plazo:** el avance real es el trabajo real dividido entre el trabajo total. El esperado es el trabajo de la línea base (o del plan actual, si no hay línea base) hasta la fecha de estado. El índice de plazo es real ÷ esperado: verde ≥ 0,95, ámbar ≥ 0,80 y rojo por debajo. En un plan sin trabajo (sin recursos) todo se pondera por duración y no se muestra la curva S.
- **Valor ganado:** el del motor se calcula con costos y necesita línea base y tarifas. Por eso SPI y CPI por costo solo se muestran cuando hay datos. El índice principal usa trabajo, que existe en cualquier plan con recursos.
- **Línea base sin trabajo por periodo:** muchos archivos de MS Project guardan solo fechas de línea base, como los ejemplos. En ese caso la curva de línea base se estima repartiendo el trabajo de cada tarea de forma lineal entre sus fechas de línea base, y el panel lo indica.
- **Avance por fase:** las fases son el primer nivel, o el segundo si todo cuelga de un único resumen. El esperado a la fecha supone avance lineal entre las fechas de cada tarea (las de línea base si las hay), ponderado por trabajo o duración.
- **Gráfico:** un solo eje (% del total). Las series tienen colores categóricos validados para daltonismo en claro y oscuro, la línea base es discontinua, hay etiquetas al final de cada línea, leyenda, tooltip con cruz y una vista de tabla como alternativa. Los estados (en plazo, algo retrasado, retrasado) siempre llevan icono y texto.

## D-33 · Tooltips explicativos en toda la interfaz

- **Para qué:** la app la usarán personas que no conocen la gestión de proyectos ni ProjectLibre. Cada control cuyo propósito no es obvio explica qué hace y, si hace falta, con un ejemplo («3FF», «Ana[50%]», «1,00 = al día»).
- **Una sola capa (`Tooltips.tsx`):** en lugar de un componente por control, un oyente global muestra una burbuja con estilo para cualquier elemento con `title`. Aparece tras una breve pausa con el ratón, al momento con el foco de teclado visible, y se oculta con Esc, al hacer clic, al desplazar o al salir. Mientras se muestra, el `title` se retira del elemento para que no salga también el tooltip nativo, y se repone al ocultarse. Así el texto sigue siendo la descripción accesible y basta con escribir `title` en el JSX.
- **SVG:** los navegadores ignoran `title` en elementos SVG y un hijo `<title>` añade un tooltip nativo propio, así que barras, vínculos e histograma usan `data-tip`.
- **Pistas visuales:** las cabeceras de columna, indicadores y títulos con explicación llevan un subrayado punteado (`.help-label`, cursor de ayuda). Los indicadores del seguimiento se pueden enfocar con el teclado para leerla.
- **Contenido:** en español llano, sin jerga sin explicar. Las columnas guardan su ayuda en `columns.tsx` (`help`), junto a su definición. Los textos describen el comportamiento real, verificado en el código (p. ej. qué es deshacible y qué no).

## D-34 · Actualizar desde Jira: estado y horas cargadas

- **Qué:** un botón (Archivo → Actualizar desde Jira…, y en Seguimiento) consulta las incidencias que ya están en el plan (tareas «CLAVE · …», D-26) y pasa su estado al avance de cada tarea. Siempre con vista previa, casillas por tarea y un solo paso de deshacer. Jira sigue siendo de solo lectura: una o más peticiones GET `search` con `key in (…)`, de 50 en 50, y `validateQuery=false`, para que una clave borrada o movida no haga fallar la consulta entera. Esas claves salen como «No encontrada» y no se tocan.
- **Del estado al % completado:**
  - Categoría «done»: 100 %.
  - Con horas cargadas: cargado ÷ (cargado + restante), como la barra de progreso de Jira. Si no hay estimación restante, se usa la original menos lo cargado. Sin terminar, el máximo es 99 % y el mínimo 1 %.
  - «new» (por hacer) sin horas: 0 %.
  - En curso sin horas: no cambia, porque Jira no dice cuánto falta y un número inventado engañaría al seguimiento.
  - Se usa la categoría del estado, no su nombre, porque cada Jira nombra sus estados a su manera.
- **Trabajo (opcional, apagado por defecto):** pone el trabajo de la tarea en cargado + restante, antes del %, así el trabajo real del plan coincide con las horas cargadas. Solo en tareas con recursos. En unidades fijas cambia la duración: lo calcula el motor, como si se escribiera en la columna Trabajo. Está apagado por defecto porque mueve fechas.
- **Fecha de estado:** casilla para ponerla en hoy, marcada cuando no lo es, porque el avance traído es el de hoy.
- **Fases:** una tarea resumen con clave no se cambia: su avance sale de sus tareas.
- **Decimales:** al probar esto apareció un fallo de la pestaña Esfuerzo (D-30). Con el sistema en español, el motor lee «1.5h» como 15 h, porque el punto agrupa miles. Ahora Trabajo y Duración aceptan «1.5» y «1,5» (uno o dos decimales) y se pasan al separador del sistema. Tres cifras tras el separador se tratan como miles.

## D-35 · El asistente y GitHub Copilot

- **Contexto:** GitHub Models, la API compatible con OpenAI de GitHub, se retiró el 30 de julio de 2026. La primera versión de esta decisión concluía que Copilot no se podía usar y bloqueaba sus direcciones. Era un error: Copilot tiene una API compatible con OpenAI en `api.githubcopilot.com`, la que usan n8n, LiteLLM, Pydantic AI o Docker. GitHub no la publica como API para otras apps (su camino oficial es el Copilot SDK), pero funciona con un token de GitHub de una cuenta con licencia.
- **Decisión:** el asistente tiene dos proveedores, «Compatible con OpenAI» (como antes) y «GitHub Copilot». Copilot usa las mismas peticiones (`/chat/completions` y `/models`) con dos diferencias:
  - la dirección por defecto, editable para Business, Enterprise o GHE.com (`copilot-api.SUBDOMINIO.ghe.com`);
  - la cabecera `Copilot-Integration-Id`, que la API exige. Por defecto `copilot-developer-cli`, el valor que Docker y LiteLLM documentan para tokens personales; se puede cambiar en «Avanzado».
- **Lo que no se hace:** no se imitan cabeceras de un editor (Editor-Version, User-Agent de VS Code), no hay intercambio por tokens internos (`copilot_internal`) ni inicio de sesión con el client ID de otra app. El usuario pega un token propio, que se guarda como los demás (solo en `settings.json`, nunca en el navegador).
- **Ver modelos:** `GET /models` lista los modelos de chat (para Copilot, los que permiten la licencia y la política de la organización) y la configuración los muestra en una lista.
- **Errores:** un 401, 403 o 400 de Copilot explica qué revisar: licencia, política de la organización, dirección del plan. Una dirección de GitHub Models avisa de que se retiró.
- **Riesgos, explicados en la ayuda:** la API puede cambiar sin aviso, cada mensaje cuenta para la cuota de Copilot, y el uso tiene que ser uno que la empresa permita.
- **Pendiente:** integrar el Copilot SDK oficial (Java, `com.microsoft:copilot-sdk`) si esta API deja de funcionar o la empresa lo exige.

## D-36 · Riesgo, Mi trabajo y Mi equipo con datos del plan

- **Contexto:** las tres secciones eran avisos (D-11). El motor no tiene registro de riesgos, cuentas de usuario ni repositorio de recursos compartido, pero el plan ya tiene lo necesario para responder las preguntas de esas secciones.
- **Riesgo:** reglas fijas sobre el plan a la fecha de estado (o hoy, si no hay), sin probabilidades ni impactos inventados:
  - **alto:** fecha límite incumplida, vencidas sin terminar;
  - **medio:** un día o más de retraso frente a la línea base, recursos sobreasignados (el mismo informe de la redistribución), ruta crítica, sin persona asignada;
  - **bajo:** menos de 3 días laborables de margen total, sin predecesoras o sin sucesoras (un vínculo de la fase cuenta), restricciones que fijan una fecha (debe comenzar/finalizar el, no comenzar/finalizar después del), más de 20 días laborables.
  
  Las tareas incluyen ahora `deadline`, `totalSlack` y `constraintType` del motor. Una regla que no aplica (sin línea base, sin recursos) se dice, en vez de darla por buena.
- **Identidad:** no hay cuentas. «Mi trabajo» pide elegir un nombre de recurso y lo guarda en el navegador (`localStorage`), sin enviarlo a ningún sitio. Ese nombre lo usa también el filtro «Mis tareas».
- **Varios proyectos:** «Mi trabajo» y «Mi equipo» usan todos los proyectos abiertos, menos los escenarios y las propuestas del asistente, que son copias y duplicarían el trabajo. La misma persona en dos planes se reconoce por el nombre, sin distinguir mayúsculas. Su trabajo se suma, y su capacidad es la mayor de sus calendarios, no la suma.
- **Mi equipo:** `GET /api/team?start&end&step` calcula la carga con la distribución de trabajo del motor, la misma del histograma de recursos (máximo 260 periodos). La vista muestra 12 semanas: hasta 50 %, 50–85 %, 85–100 % y más de 100 %, cada celda con su porcentaje escrito y un icono cuando hay sobreasignación (no depende solo del color).
- **Editar desde Mi trabajo:** el avance se guarda en su proyecto con el mismo `PATCH` de la tabla, y se deshace con Ctrl+Z en ese proyecto. Si el proyecto no es el abierto, solo queda marcado como modificado.
- **Filtros y columna:** «Mis tareas» y «Activas entre dos fechas» son filtros de vista, como «Con recursos sobreasignados». La columna «Calendario» está en la vista Esfuerzo y ofrece los calendarios base del proyecto; vacía, la tarea vuelve al calendario del proyecto y sus recursos.

## D-37 · Guardar sin perder el archivo, y recursos con espacios

- **Contexto:** un `.pod` real quedó en 47 bytes: solo el separador `ProjectLibreSeparator_MSXML`, sin proyecto. `LocalFileImporter.exportFile` captura sus propios errores: si falla la serialización y la exportación MSXML, escribe la cabecera y nada más. Cadence escribía directamente sobre el archivo del usuario y solo comprobaba que no estuviera vacío. Así el guardado «salía bien», la copia de recuperación se borraba y el archivo original quedaba destruido.
- **Decisión:** el motor escribe en una copia en `.guardando/`, junto al destino (mismo disco, el cambio final es atómico; el motor necesita la extensión real, por eso no es un `.tmp` suelto). Esa copia se vuelve a leer como la lee el escritorio (versión y `DocumentData`). Solo si se lee bien reemplaza al archivo del usuario; si no, el archivo anterior no se toca, el proyecto sigue con cambios sin guardar y el error explica la causa, obtenida serializando otra vez con la excepción visible (la traza va al log). Descargar, exportar y la copia automática pasan por la misma comprobación, así que una copia de recuperación buena nunca se reemplaza por una rota. El núcleo no se modifica.
- **Recursos con espacios:** un plan tenía recursos guardados con un espacio al final del nombre («Luis »). El motor recorta cada nombre que se escribe en Recursos, pero lo compara con los del pool tal cual, así que esos recursos no se podían asignar («Valor no válido para Nombres del Recurso»). Ahora cada nombre escrito se recorta, y un recurso que solo difiere por esos espacios se renombra al nombre recortado en el mismo paso de deshacer. Los nombres nuevos o editados se guardan recortados.

## D-38 · Jira: fechas del plan frente a las de los tickets, y más formas de entrar

- **Contexto:** es habitual que el plan sea el roadmap del equipo y que cada tarea sea un ticket de Jira, con la clave al principio del nombre tal como se pega desde Jira («WEB-12⇥[API] …»). Hace falta ver qué tickets tienen otra fecha o ya vencieron sin que nada cambie la fecha que se puso en el plan. Además, el inicio de sesión fallaba sin decir por qué.
- **Vínculo tarea–ticket:** `JiraSync.keyOf` acepta la clave al principio del nombre con espacios o tabulaciones alrededor, entre corchetes y seguida de cualquier separador. Lo usan también Importar y Actualizar desde Jira, que antes solo reconocían «CLAVE · …».
- **Sección Jira (solo lectura):** `POST /api/projects/{id}/jira/dates` lee los tickets de las claves del plan (y, si se da, la consulta JQL del roadmap) con GET, y los compara con el plan por día de calendario: los días del motor en UTC, como los muestra la web, y «hoy» en la zona del servidor. Cada tarea queda en uno de estos estados:
  - fecha distinta: el fin del plan no coincide con la fecha de fin del ticket, o el inicio con la de inicio si se eligió una;
  - pasaron días: sin terminar (ni al 100 % en el plan ni en la categoría «done» de Jira), con el fin del plan o la fecha de Jira ya pasados;
  - al día, sin fecha en Jira, terminada, o no encontrada.

  Los tickets del roadmap que no están en el plan se listan aparte y se pueden llevar a Importar de Jira, que tiene vista previa. **Nada cambia fechas del plan.** No se guarda ningún registro: se calcula al consultar, y la vista avisa si el plan cambió desde entonces.
- **Qué fecha del ticket:** por defecto la fecha de vencimiento. Se puede elegir otra de las fechas de Jira (`GET /field`, tipos date y datetime), por ejemplo *Target end* y *Target start* de los roadmaps. Se guarda en `settings.json` porque depende de cada Jira.
- **Entrar:**
  - sin usuario, token personal como Bearer (como antes);
  - con usuario, Basic: usuario y contraseña en un Data Center sin tokens personales, o correo y token de API en Cloud.
  
  Las direcciones `*.atlassian.net` usan la API 3 y la búsqueda que Cloud mantiene (`/rest/api/3/search/jql`, paginada con `nextPageToken`). Cloud no tiene `validateQuery=false`, así que si una clave no existe se pregunta clave por clave.
- **Errores:** un 401 da un consejo según la configuración: token sin usuario, Cloud sin correo, posible SSO. `X-Seraph-LoginReason: AUTHENTICATION_DENIED` se explica como CAPTCHA por intentos fallidos. Una página HTML en vez de JSON se explica como página de inicio de sesión de la empresa o dirección incompleta (`…/jira`). Ningún mensaje incluye credenciales.
- **Límites:** el SSO por navegador (SAML/OIDC) no se admite: Jira tiene que aceptar un token o una contraseña por su API. La parte de Cloud sigue la documentación de Atlassian y no se probó contra un Jira Cloud real.

## D-39 · Las tareas terminadas no cuentan como sobreasignación

- **Contexto:** el aviso de sobreasignación de la vista Proyecto, su filtro y la columna de la tabla marcaban también tareas al 100 %. Su trabajo ya está hecho: no es un riesgo y redistribuir no puede moverlo. La vista Riesgo ya las dejaba fuera (D-36), pero el informe del que salen esas marcas no.
- **Decisión:** la carga de un recurso en un día es su trabajo programado menos el de sus tareas terminadas, y esas tareas no se listan. «Redistribuir ahora» usa la misma carga y tampoco cuenta ni mueve tareas terminadas, así que lo que corrige coincide con lo que marca el aviso. Una tarea empezada pero sin terminar sigue contando entera, como antes.

## D-40 · Feriados que el motor no veía

- **Síntoma:** en un plan con el calendario lleno de feriados, las tareas nuevas no los respetaban: una tarea de tres días que empezaba el viernes trabajaba el lunes feriado.
- **Causa 1, feriados a otra hora:** el motor guarda cada excepción con la medianoche UTC de su día y solo encuentra un día por esa clave exacta. Parte de los feriados del archivo estaban guardados a las 06:00 UTC. La lista de excepciones los mostraba, pero la vista de mes y la programación no los encontraban, así que no movían ninguna tarea. Agregar un feriado desde la web los guarda bien en cualquier zona horaria, así que vienen de otro lado (otra herramienta o una importación).
- **Solución a la causa 1:** al abrir un archivo, `Calendars.alignExceptions` mueve cada excepción de los calendarios que usa el plan a la medianoche del día en que figura, con sus horas. Si ese día ya tenía su propia excepción, la copia desfasada se quita. El plan se recalcula, queda con cambios sin guardar, y un aviso lista los días laborables que ahora cuentan para revisarlos en Calendarios. A diferencia de D-29, esto se hace sin preguntar: no cambia lo que el calendario muestra, sino que hace que el motor aplique lo que ya muestra. No se puede deshacer, pero cerrar sin guardar deja el archivo como estaba.
- **Causa 2, recursos con otro calendario:** las tareas con recursos siguen el calendario de cada recurso. En ese plan los recursos se basaban en otro calendario («Standard») con menos feriados que el del proyecto, y el aviso de D-29 solo cubría la semana interna del motor.
- **Solución a la causa 2:** el calendario del proyecto avisa también cuando hay recursos que trabajan feriados suyos porque ni su calendario base ni el propio los tienen, lista esos días y ofrece el mismo botón «Basar esos recursos en …» de D-29. No se cambia nada solo: puede haber recursos con otro calendario a propósito.

## D-41 · Quitar recursos mantiene el trabajo de la tarea

- **Síntoma:** una tarea de 60 días a la que se le ponían tres recursos bajaba a 20 días (el trabajo se reparte), pero al quitárselos no volvía a 60.
- **Causa:** en una tarea condicionada por el esfuerzo, el motor mantiene el trabajo cuando se agregan recursos, pero cuando se quitan mantiene la duración. El trabajo se pierde: al quitar los tres, la tarea quedaba en 20 días y con un tercio de las horas.
- **Decisión:** en las tareas condicionadas por el esfuerzo que no empezaron, un cambio de recursos conserva el trabajo total, en el mismo paso de deshacer. Si quedan recursos, el trabajo se reparte entre ellos y la duración se alarga. Si no queda ninguno, la duración vuelve a ser el trabajo a jornada completa (480 h son 60 días de 8 h). No aplica si la misma edición fija el trabajo o la duración, ni a tareas empezadas.

## D-42 · Importar una épica de Jira con sus tareas

- **Necesidad:** el roadmap tiene una tarea que hace de placeholder de una épica (por ejemplo «Checkout»), y la épica ya existe en Jira con sus incidencias. Cargarlas una por una a mano es lento.
- **Decisión:** Importar de Jira tiene una pestaña **Épica** (también el botón «Importar épica…» de la sección Jira). Se pega la clave o el enlace de la épica y se traen sus incidencias, solo con GET. Primero se pregunta por `parent` (Cloud y Data Center recientes) y después por `"Epic Link"` (Data Center anterior); una consulta que Jira rechaza cuenta como sin respuesta.
- **Dónde van:** se sugiere la tarea del plan que lleva la clave de la épica o, si no hay, una con el mismo nombre (sin tildes ni mayúsculas, o uno contenido en el otro con al menos cinco letras). El usuario puede elegir otra tarea o una fase nueva al final del plan con el nombre de la épica.
- **El placeholder pasa a ser la fase:** sus fechas y su trabajo salen de las tareas nuevas. Se le quitan los recursos, porque el motor conserva las asignaciones de una fase y ese trabajo se contaría dos veces. Por defecto se le antepone la clave de la épica («WEB-100 · Checkout») para que la sección Jira la compare con la épica y una nueva importación la encuentre.
- **Fechas:** las tareas nuevas quedan con «No comenzar antes de» el inicio del placeholder (o la fecha de inicio de la épica en Jira, si no hay placeholder), para que no salten al inicio del proyecto. El usuario puede cambiar o vaciar esa fecha. Las tareas que ya estaban en el plan no cambian de fecha.
- Todo es un solo paso de deshacer: vuelve el placeholder con su nombre, duración y recursos, y se quitan las tareas y los recursos creados.

## D-43 · La fecha comprometida del placeholder queda como fecha límite

- **Problema:** al importar una épica en su placeholder (D-42), el placeholder pasa a ser una fase y su fin sale de las tareas de la épica. La fecha que estaba comprometida en el roadmap se perdía.
- **Decisión:** al importar, el fin del placeholder queda como **fecha límite** de la fase (casilla marcada por defecto en el diálogo, solo si la tarea no tenía ya una). La fecha límite no mueve el plan.
- **Dónde se ve:** el Gantt marca la fecha límite de cada tarea o fase con una bandera, roja cuando el fin previsto la pasa. Riesgo avisa también por las fases, no solo por las tareas. La columna «Fecha límite» de las vistas Seguimiento y Línea base permite cambiarla o borrarla.
- **Deshacer:** la edición del motor no sabía volver a «sin fecha límite», así que deshacer dejaba la fecha puesta. Las fechas límite se cambian ahora con su propio paso de deshacer.
- **De paso:** la búsqueda de tareas muestra también las fases cuyo nombre coincide (antes solo las mostraba si alguna tarea de adentro coincidía), así que buscar la clave de una épica encuentra su fase.

## D-44 · Traer los cambios de una épica ya importada

- **Necesidad:** después de importar una épica (D-42), en Jira se le agregan incidencias, se cierran o se mueven a otra épica. El plan tiene que poder ponerse al día sin volver a cargarlo a mano.
- **Dónde:** la sección Jira lista las **Épicas del plan** (fases cuyo nombre empieza con una clave). Al consultar Jira revisa cada una y resume qué cambió: nuevas, cerradas, con otros cambios y las que ya no están en la épica. «Traer cambios…» abre Importar de Jira en esa épica con la vista previa. Solo se lee de Jira.
- **Qué se aplica, en un solo paso de deshacer:**
  - Las nuevas se crean dentro de la fase, sin empezar antes que ella.
  - Las que cambiaron en Jira (nombre, responsable, estimación, fecha de vencimiento, bloqueos) se actualizan como en cualquier importación.
  - El avance sale del estado: cerrada en Jira es 100 %, y con tiempo cargado es cargado ÷ (cargado + restante), como en «Actualizar desde Jira» (D-34). Las fases no se tocan: su avance sale de sus tareas.
  - Las tareas de la fase cuya incidencia ya no está en la épica se pueden quitar del plan. Vienen marcadas, salvo las que tienen avance, que se marcan a mano. Si Jira no devuelve ninguna incidencia para la épica, no se propone quitar nada: no se puede distinguir una épica vacía de una consulta que no encontró nada.
- **Lo que no cambia:** las fechas de las tareas que ya estaban en el plan y la fecha límite de la fase (D-43). Después de aplicar, la sección vuelve a revisar las épicas.

## D-45 · Eliminar a una persona avisa en qué tareas está

- **Necesidad:** al importar una épica puede entrar alguien que ya no está en el equipo. Eliminarlo tiene que quitarlo de todas sus tareas, y conviene ver antes cuáles son.
- **Diálogo:** «Eliminar» en Personas abre un aviso con sus tareas (las terminadas marcadas) y dos opciones: quitarla de esas tareas, o pasarlas a otra persona del mismo tipo, con la misma dedicación. Si no está en ninguna tarea, el aviso lo dice.
- **Motor:** `Ops.deleteResource(id, uid, reassignTo)` primero cambia la gente de cada tarea como lo haría una edición de la celda (D-41: en las tareas condicionadas por el esfuerzo el trabajo se conserva y la duración se ajusta) y después borra a la persona. Todo es un paso de deshacer. `DELETE /resources/{uid}?reassignTo=…`.
- Antes la persona se borraba directamente y el motor la sacaba de las tareas perdiendo su parte del trabajo.

## D-46 · Asignar personas a varias tareas a la vez

- **Dónde:** con varias tareas seleccionadas (Ctrl o Mayús + clic), «Personas…» abre la asignación en bloque. Con una sola tarea sigue abriendo el selector de siempre, con dedicación por persona.
- **Modos:** Agregar (se suman a quienes ya están), Quitar (salen de donde estén) y Reemplazar (cada tarea queda solo con las elegidas; sin elegir a nadie, las deja sin personas). Cada persona muestra en cuántas de las tareas elegidas está ya. Se puede crear una persona desde el diálogo.
- **Motor:** `Ops.assignPeople(id, uids, resourceUids, mode)`, `POST /tasks/assign`. Las fases se saltean (su gente sale de sus tareas). Quien se agrega entra a jornada completa, o a su capacidad si es menor, como en el selector de una tarea. Cada cambio conserva el trabajo de las tareas condicionadas por el esfuerzo (D-41). Un paso de deshacer.

## D-47 · «Personas» en lugar de «Recursos», y logo nuevo

- **Palabra:** la interfaz dice «Personas» (sección, columna, botones, avisos, mensajes del motor y del asistente) en lugar de «Recursos», que suena corporativo. Los equipos y materiales siguen existiendo; la ayuda de la sección lo aclara. El código y la API siguen usando `resource`, igual que el motor.
- **Logo:** una «C» blanca cuya línea de tiempo sale por la abertura hacia un hito, sobre un cuadrado azul con degradé (`components/Logo.tsx`, el mismo dibujo en `public/favicon.svg`). Aparece en la barra lateral, como ícono de la pestaña y en el pie del informe impreso. Es la marca propia de la app: los logos de ProjectLibre y OpenProj que exige la CPAL siguen arriba a la izquierda, encima.

## D-48 · El acento de la app pasa al azul del logo

- **Qué cambia:** el color de acento (botones principales, selección, foco, barras del Gantt e histograma de carga) pasa del verde azulado al azul del logo (D-47), en los dos temas. Las superficies neutras, el rojo de crítico y sobreasignado, el ámbar de hoy y el violeta de los hitos no cambian.
- **Valores:** claro `#1d4ed8` (fuerte `#1e3a8a`, suave `#e7eefc`, barras `#5a86e0`); oscuro `#60a5fa` (fuerte `#93c5fd`, suave `#16233d`, texto sobre acento `#071631`, barras `#3b76d6`).
- **Contraste:** el texto en acento queda en 6,7:1 sobre blanco y 6,9:1 sobre la superficie oscura; el texto sobre el botón, en 6,7:1 y 7,1:1; las barras, en más de 3:1 contra el fondo.

## D-49 · The attribution block keeps only the two logos

- **Request:** remove the attribution block at the top left. The CPAL 1.0 (Exhibit B and section 14) requires the original developers' attribution to stay visible on every screen, so it cannot go away.
- **What changed:** the block keeps only what the licence asks for: the ProjectLibre logo (144×31) above the OpenProj logo (≥100×25), each linked to its site, at the top left. The explanatory text under them was removed; the link names and an `aria-label` ("Scheduling engine: ProjectLibre / OpenProj (CPAL 1.0)") say what they are. The print report keeps its own copy (D-31).

## D-50 · Compare against the last save, the baseline or another file

- **Before:** the Compare section only worked in a scenario (D-25), so it was greyed out most of the time.
- **Now it is always on**, with four sources: the scenario's base plan (in a scenario), the **last saved** version of the plan, its **baseline**, or **another file** from the plans folder (an earlier copy).
- **Engine:** `Compare.compare(id, against, file)`. The last save and other files are opened aside (`Engine.openAside`, which renames open plans for a moment because the engine does not allow two open plans with the same name) and closed afterwards; tasks and people are matched by name and, for repeated names, by order. The baseline comes from the plan's own baseline fields. `GET /comparison?against=scenario|saved|baseline|file&file=…`.
- **Save baseline:** with no baseline, the view offers «Save the plan as baseline» (`Ops.saveBaseline`, `POST /baseline`, one undo step); it is also in the Ctrl+K palette.
- **Summary:** a plain-text summary ready to copy (finish, work and cost; new, removed, finished and moved tasks; who is now or no longer overallocated), so the update can be pasted into an email or a chat.
- **Limit:** matching by name means a renamed task shows as removed and new.

## D-51 · Jira dates next to the Gantt bars

- **Toolbar toggle «Jira dates»**, only when the plan has tasks with a Jira key. The choice is remembered in the browser.
- Each task linked to a ticket gets a mark at its ticket's date (the date chosen in the Jira section: due date, *Target end*…), highlighted when it differs from the plan. The tooltip gives both dates and the difference in days.
- It reuses the Jira section's query (`loadJiraDates`, with the roadmap JQL kept in the browser) and its cache, and a refresh button reads Jira again. **Read-only, and the plan's dates never change**, like the Jira section (D-38).

## D-52 · Import holidays from an .ics file

- **Where:** Calendars → Exceptions → «Import holidays (.ics)…».
- **Reading the file:** in the browser (`parseIcs`), so the file is not uploaded. It unfolds lines, reads each `VEVENT` (`DTSTART`, `DTEND` exclusive for all-day events), expands yearly `RRULE`s with `COUNT` or `UNTIL`, and skips cancelled events. By default it only lists days from the plan's start on.
- **Choosing:** each day has a checkbox; days that are already holidays or fall on a non-working day are marked and left unchecked. Buttons: all, working days only, none.
- **Engine:** `Calendars.addHolidays(id, key, days)` sets each day as non-working at midnight UTC (D-40), 1000 days at most, in one undo step («Import N holidays»). `POST /calendars/{key}/holidays`.

## D-53 · Search and commands with Ctrl+K

- **Ctrl+K** (or the «Search» button in the top bar) opens a palette that finds actions (save, undo, import a Jira epic, save baseline, new scenario, export to PDF…), sections, tasks (by name or number) and people. Arrows move, Enter runs, Esc closes.
- With no text it only shows actions and sections; the search ignores case and accents. It works inside text fields too, because Ctrl+K has no other use there.
- ARIA combobox and listbox, so it can be used with a screen reader.

## D-54 · Holidays reach people after reopening a plan

- **Problem found while testing D-52:** after saving and reopening, people were based on a hidden copy of the project calendar with the same name and the same days. Holidays added to the visible project calendar did not reach them, so tasks with people did not move.
- **Fix on open:** `Calendars.unifyTwins` bases those people on the project calendar itself when the copy has the same name, the same week and the same exceptions. It changes no date: the calendars are identical. Same-name twins stay hidden in the list.
- **Second problem:** closing a plan left its people and tasks registered as users of shared base calendars; editing that calendar later failed inside the engine. `Calendars.forget` now removes the closed plan's objects from every calendar's users.
- Covered by `CalendarTest` (holidays reach people directly and after save and reopen).

## D-55 · The app is in English

- **Request:** the user asked for the app in English only, with no language switch. Every screen, tooltip, dialog, engine message, undo label and the assistant's instructions and tools are in English. The assistant still answers in the user's language.
- **Dates and numbers:** `en-GB` formats, so dates stay day/month/year (`15/12/26`) and weeks start on Monday.
- **Docs:** the README is in English. This log stays in Spanish up to D-48; new entries are written in English.
- **Not renamed:** the recovery folder keeps its name (`projects/.recuperacion/`) so existing copies are still found, and the code and API keep their English identifiers.

## D-56 · Jira: «depends on» and «is needed by» links, the type in the name, a person changed in the plan stays

- **Links:** any Jira link type now counts by its wording, seen from either issue (`JiraClient.order`): «is blocked by», «depends on», «requires», «needs» put the other issue before; «blocks», «is needed by», «is required by», «is depended on by» put it after; «relates to», «duplicates», «clones» say nothing about order. Spanish wordings count too. `JiraIssue.blocks` is new (issues that go after); `blockedBy` keeps the ones that go before.
- **Import:** each pair becomes one finish-to-start link, even when the task that waits is already in the plan and not imported again. Pairs the engine would refuse (a loop in Jira, a phase and its own task) are left out with the engine's own test (`Task.dependsOn`) instead of failing the whole import. The preview tells each link once: «after X» on the issue that waits, or «before Y» when only the other one is being imported.
- **Type first:** imported tasks are named «[Bug] WEB-12 · Summary». `keyOf` (and the web's `JIRA_KEY`) accept one bracketed word before the key, so «[API] WEB-12 …» also counts as WEB-12. Tasks named the old way are offered the type at the next import («type «Bug» at the start of the name»). An epic's phase keeps «WEB-100 · Name».
- **Bug fixed:** refreshing an epic offered to put back Jira's assignee on a task whose person was changed in the plan. Now the task keeps who Jira had at the last import in its Text30 field («Jira assignee: Ana Pérez»; saved in the .pod, visible as Text30 in desktop ProjectLibre; a Text30 holding anything else is left alone). On refresh: if Jira still says the same person, the plan's person stays and the preview only notes «Jira: X, the plan keeps Y»; if Jira reassigned the issue since, the reassignment is offered. Tasks imported before this have no record: the plan's person stays and an unassigned task gets Jira's. Phases are never assigned (D-42). People are only created for the assignments actually made.
- Covered by `JiraTest` (links by wording, links to tasks already in the plan, a loop, a person kept across save and reopen, a Jira reassignment, old tasks).

## D-57 · .pod files from a newer ProjectLibre are read in full

- **Problem:** newer ProjectLibre versions save .pod files whose classes are in `com.projectlibre1.*` instead of `com.projity.*`. The engine cannot read them and `LocalFileImporter` falls back to the MS Project XML that the file also carries. That fallback loses a lot: people's own calendars and time off are missing (the XML points to calendars it does not include), holidays move by the computer's time zone (the D-40 notice), the default start and finish times arrive shifted by the time zone, and tasks are stretched through their timephased work. A 1-day task showed «1.625 days», a 1.5-day one «1.625 days», and so on.
- **Fix (`NewerPod`, no core change):** before opening, a .pod whose stream names `com.projectlibre1.` classes is rewritten as a classic one in a temporary file. The outer stream is read with the classic classes (same simple names and same serialVersionUID; only arrays' ids differ, and Java ignores them). Every object the document keeps serialized inside it (tasks, people, calendars; the last two zipped) gets its class names renamed in place, with each name's length written again. The engine then opens the copy like any other .pod, and the copy is deleted. If anything fails, the old XML fallback still runs.
- **Saving** writes the classic .pod format to the same file. A notice says so on open and points to File → Export MS Project XML for a ProjectLibre that does not open it.
- Covered by `NewerPodTest`: a sample turned into the newer format by the reverse renaming opens with the same tasks, durations, dates, people and links as the original.

## D-58 · Insert another plan into the open one

- **Request:** add a .pod and its tasks into an existing plan, for example a teammate's plan into a roadmap.
- **Where:** File → Insert another plan… (and Ctrl+K). The file comes from the plans folder or from the computer (read from a temporary file that is then deleted); .pod, .mpp and .xml are accepted, and newer ProjectLibre .pod files too (D-57). A preview shows its tasks, phases, milestones, links and dates, and which of its people the plan already has.
- **A copy, not a link:** the file is read aside (like Compare, D-50) and its tasks are built again with the same edits the table makes, in one undo step («Insert «X» (N tasks)»). Later changes to the file do not reach the plan. The engine's own copy and paste between plans was not used: it clones tasks that still point to the other plan's people and calendars.
- **Where it goes:** a new phase at the end (named after the file, editable) or inside a task of the plan, which becomes the phase, like a Jira epic (D-42): its people leave it and, if it had no deadline, its finish becomes the deadline (D-43, optional).
- **What comes along:** outline, durations (estimated ones keep the «?»), links with their type and lag (row numbers changed to the new ones; links to other files are left out), people and their share, constraints, deadlines, notes, % complete, task type and effort driven. Work is each person's share times the duration (people are assigned first and the duration is set after, so the task keeps its length). Not copied: baselines, actual work, costs, custom fields and task calendars.
- **People:** matched by name without case, accents or extra spaces; they keep this plan's calendar. People the plan does not have are added (optional) with their maximum units and their own days off and special hours from the file; unchecked, their tasks stay without them.
- **Dates:** «Tasks start on» defaults to the file's start or, inside a task, that task's start. Tasks without links and without a constraint start no earlier than that day; constraint dates and deadlines move by the same number of calendar days.
- Covered by `PlanInsertTest` (a new phase, a task that becomes the phase, people matched and added with a day off, moved dates, one undo step).

## D-59 · Sub-tasks inside their task, and effort in man-days

**Sub-tasks of an epic's tasks**

- **Problem:** importing an epic brought its tasks but not their sub-tasks. Jira lists neither with «parent = epic» nor with «Epic Link» the sub-tasks of the epic's tasks: a sub-task only knows its own parent.
- **Asked for apart:** after the epic's issues, `parent in (…)` for all of them, 50 keys per query, GET like everything else (D-26). `JiraIssue.parentKey` carries the parent; Cloud also gives an epic as «parent» of its tasks, so only issues whose type is a sub-task have it.
- **In the plan:** the task becomes a section and its sub-tasks go inside. As with an epic's placeholder (D-42), a section has no people or duration of its own, or its work would count twice; its progress comes from its sub-tasks too.
- **Estimates:** a sub-task keeps its own. The ones without share equally what the others leave of the task's estimate, in whole hours when there is at least one for each (16 h between three: 6, 5 and 5), so the section adds up to the task's estimate. The odd hours go by key, so another order in Jira proposes nothing. With nothing left to share they stay without an estimate (1 day?), like any issue without one. When every sub-task is estimated and they do not add up to the task's estimate, the sub-tasks count and the preview says so.
- **People:** a sub-task nobody has goes to the task's assignee, who otherwise would be lost when the task becomes a section. The preview says «as WEB-201». The D-56 rule still holds: a person changed in the plan stays.
- **Plans imported before:** a task that is in the plan alone becomes a section when its epic is brought again: its person leaves it, and its new sub-tasks start no earlier than it did. A sub-task that sits next to its task (from an earlier flat import) moves inside; one placed anywhere else stays there. A query that brings some sub-tasks without their task does not turn it into a section.
- **To the minute:** estimates were rounded to whole hours, at least one, so 30 min became 1 h and 1.5 h became 2 h. With sub-tasks that adds up. They now keep two decimals of an hour; tasks imported with a rounded estimate are offered the exact one once.
- **Preview:** sub-tasks are listed under their task; checking or clearing a task does the same to its sub-tasks, and a checked sub-task brings its task. Below, the man-days of what is checked. In the Jira section, «The plan's epics» leaves out the sections inside an epic: they are checked with it.

**Effort in man-days**

- **Request:** an easier way to get the man-days needed, in total and by section.
- **What it is:** the engine's work divided by the plan's hours per day. Phases carry the work of what they hold. A task with nobody assigned counts as one person for as long as it lasts, which is what the engine already does (checked on the six samples: no such task has zero work, and every phase equals the sum of its tasks).
- **Where:** next to the plan's dates in the top bar, always visible. It opens **Effort in man-days** (also Ctrl+K): total, left by % complete and the part with nobody assigned, and a table by main sections, all sections or down to tasks, which can be copied to a spreadsheet (numbers in the browser's format, so a comma-decimal spreadsheet reads them). The **Effort** view has a **Man-days** column, and with several tasks selected the toolbar adds them up, counting once a task inside a selected phase.
- A plan that hangs from a single phase starts one level down: that phase would only repeat the total.

Covered by `JiraTest` (own, shared and mixed estimates; a plan imported before; an epic that loses tasks; one undo step). `PlanInsertTest` now starts from a Monday: it failed when run on some weekdays.
