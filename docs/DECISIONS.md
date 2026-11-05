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

## D-04 · Cambios en el código original: solo en el build

- No se modificó ningún `.java` de `openproj_*` ni de `projectlibre_*`. Los cambios se limitan a los `build.xml` y `build.properties`: source/target/encoding parametrizados y JAXB en el classpath.
- El target sube de 1.5 a **1.8**, el mínimo que aceptan los javac actuales. Ejecutar la app de escritorio requiere ahora Java 8+, cuando antes bastaba Java 5. En Java 11+ hay que añadir JAXB al classpath del escritorio (ver README, Limitaciones).

## D-05 · Arranque headless del motor

- `Engine` replica el arranque del escritorio sin GUI: `setStandAlone(true)`, `setVisible(false)` (sin monitores de progreso), `setBatchMode(true)` (sin diálogos), `Init.initialize()` y una `JobQueue` propia.
- Con `setBatchMode(true)`, las confirmaciones del motor, como mover una tarea antes del inicio del proyecto, se responden "Aceptar". Los avisos quedan en el log del backend y no llegan a la UI.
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
