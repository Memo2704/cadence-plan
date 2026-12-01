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

- **Riesgo**, **Mi trabajo** y **Mi equipo** aparecen en el sidebar porque lo pide el diseño, pero muestran un aviso de "no disponible" con la razón. El motor no modela riesgos, y no hay usuarios ni servidor de recursos compartidos. Mejor eso que inventar datos.
- **Cartera** lista los proyectos abiertos, la carpeta `projects/` y los ejemplos incluidos.

## D-12 · Seguridad y red

- Por defecto escucha solo en `127.0.0.1`. Sin base de datos, sin telemetría, sin llamadas externas.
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
