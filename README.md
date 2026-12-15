# Cadence Plan

Interfaz web para planificar proyectos sobre el motor de **ProjectLibre / OpenProj**. El backend Java se arranca desde la terminal y la aplicación se usa en el navegador. Lee y escribe archivos `.pod` con las mismas clases que la versión de escritorio.

> **Es un fork.** Cadence Plan deriva de [smartqubit/projectlibre](https://github.com/smartqubit/projectlibre), una copia del código de ProjectLibre 1.6.2, que a su vez actualiza OpenProj de Projity. No está afiliado ni respaldado por ProjectLibre, Inc. ni por Projity, Inc. El código original se distribuye bajo la **CPAL 1.0**. Ver [NOTICE.md](NOTICE.md) y [docs/DECISIONS.md](docs/DECISIONS.md) (D-01).

## Qué cambió respecto al original

| Área | Cambio |
|---|---|
| `openproj_*`, `projectlibre_*` | `build.xml` y `build.properties`: `source/target=1.8`, `encoding=ISO-8859-1` y JAXB en el classpath, para compilar con JDK actuales. Un único cambio en Java: un observador opcional en `com.projity.util.Alert` para que la web reciba los avisos del motor. Sin observador, el comportamiento del escritorio es idéntico (D-13). Ningún algoritmo modificado. |
| `backend/` | Nuevo servidor HTTP (Javalin) que expone el motor por REST. Incluye tests de ida y vuelta de `.pod`. Integraciones opcionales, apagadas por defecto: Jira en solo lectura y un asistente de planificación (D-26, D-27). |
| `web/` | Nueva SPA con React, TypeScript y Vite: cartera, tabla WBS, Gantt, recursos e histograma. Tema claro y oscuro. |
| `tools/` | Wrapper mínimo de Ant y dependencias fijadas con SHA-1 (`tools/deps.txt`). |
| `dev.*`, `run.*` | Scripts para el modo desarrollo y el modo ejecución. |
| `docs/` | [AUDIT.md](docs/AUDIT.md) (auditoría del repo original) y [DECISIONS.md](docs/DECISIONS.md). |
| `README.md` | Sustituido. El original era texto promocional del producto comercial. |

## Requisitos

- **Java JDK 17 o superior.** Probado con Temurin 21. `java` debe estar en el `PATH`, o definido `JAVA_HOME`.
- **Node.js 18 o superior** con npm. Probado con Node 24.
- Conexión a internet la primera vez, para descargar desde Maven Central y npm: Ant, JAXB, Javalin y los paquetes de npm. Se guardan en `.tools/` y `web/node_modules/`.
- **No** hace falta instalar Ant ni Maven.

## Uso rápido

### Modo ejecución (para usar la app sin tocar código)

Compila el frontend, lo sirve desde el backend y abre http://localhost:8080.

```bash
./run.sh
```

```bat
run.bat
```

### Modo desarrollo

Backend en http://localhost:8080 y Vite con recarga en caliente en http://localhost:3000 (redirige `/api` al backend). Abre el navegador.

```bash
./dev.sh
```

```bat
dev.bat
```

`Ctrl+C` detiene ambos procesos.

### Comandos sueltos

```bash
tools/ant.sh -f backend/build.xml dist    # motor original + backend → backend/build/dist/
tools/ant.sh -f backend/build.xml test    # tests originales + ida y vuelta .pod
tools/ant.sh -f backend/build.xml run     # solo la API en :8080
cd web && npm ci && npm run build         # frontend → web/dist/
```

En Windows, usa `tools\ant.cmd` en lugar de `tools/ant.sh`.

Opciones del backend (flag o variable de entorno): `--host`/`CADENCE_HOST` (por defecto `127.0.0.1`), `--port`/`CADENCE_PORT` (`8080`), `--projects`/`CADENCE_PROJECTS` (`./projects`), `--static`/`CADENCE_STATIC` (carpeta del frontend compilado), `--samples`/`CADENCE_SAMPLES`, `--autosave`/`CADENCE_AUTOSAVE` (segundos entre copias de recuperación, `60`; `0` las desactiva) y `--settings`/`CADENCE_SETTINGS` (archivo de ajustes de las integraciones, por defecto `~/.cadence-plan/settings.json`).

## Configurar Jira y el asistente

Las dos integraciones son opcionales y están apagadas hasta que las configuras. Se configuran desde **Ajustes de integraciones**, el botón con controles deslizantes de la barra superior, a la derecha. "Importar de Jira…" y el panel del asistente también llevan a esos ajustes si aún no están configurados.

**Jira (solo lectura)**

1. En Ajustes, escribe la **Dirección de Jira**, la misma con la que lo abres en el navegador (por ejemplo `https://jira.empresa.com`, `https://empresa.com/jira` o `https://empresa.atlassian.net`).
2. Elige cómo entrar:
   - **Jira Data Center / Server con token personal:** en Jira, abre tu perfil → **Tokens de acceso personal** → **Crear token**. Deja **Usuario o correo** vacío y pega el token.
   - **Data Center sin tokens personales:** escribe tu usuario y tu contraseña.
   - **Jira Cloud (`*.atlassian.net`):** tu correo como usuario y un **token de API** (id.atlassian.com → Seguridad → Tokens de API). La contraseña de la cuenta no sirve.
3. Pulsa **Probar conexión**: guarda los datos y muestra "Conectado como …". Si falla, el mensaje dice qué probar: credenciales rechazadas, CAPTCHA por intentos fallidos (entra una vez desde el navegador), o una página de inicio de sesión de la empresa (SSO) en lugar de Jira (D-38).
4. La sección **Jira** de la barra lateral compara las fechas del plan con las de sus tickets: una tarea va con su ticket si su nombre empieza con la clave (`WEB-123 …`, también con tabulaciones, como queda al pegar desde Jira). Lista aparte las **fechas distintas** (por días, + si Jira es más tarde), las tareas en las que **pasaron días** (fin del plan o fecha de Jira vencidos sin terminar), los tickets sin fecha, los que no se encuentran y, si escribes la consulta JQL del roadmap, los tickets que **solo están en Jira**. Se elige con qué fecha del ticket se compara (fecha de vencimiento, *Target end*, *Target start*…). **No cambia ninguna fecha del plan** ni nada en Jira.
5. Usa **Archivo → Importar de Jira…**: en la pestaña **Épica** pega la clave o el enlace de una épica, o en **Consulta JQL** escribe una consulta, y pulsa **Buscar**. Las incidencias de una épica van dentro de la tarea que la representa en el plan (por ejemplo un placeholder con su nombre), que pasa a ser una fase, o en una fase nueva (D-42).
6. Más adelante, **Archivo → Actualizar desde Jira…** (o el botón del mismo nombre en **Seguimiento**) consulta el estado y las horas cargadas de las incidencias que ya están en el plan y actualiza el avance de sus tareas. Muestra antes qué va a cambiar:
   - Terminada en Jira: 100 %.
   - Con horas cargadas: cargado ÷ (cargado + restante), como la barra de progreso de Jira (sin terminar, como mucho 99 %).
   - Por hacer sin horas: 0 %. En curso sin horas: no cambia.
   - Opcional: poner el trabajo de la tarea en cargado + restante, y la fecha de estado en hoy. Todo es un solo paso de deshacer (D-34).

**Asistente: GitHub Copilot o un servicio compatible con OpenAI**

En Ajustes, elige el **Proveedor**.

*Con tu licencia de GitHub Copilot:*

1. Elige **GitHub Copilot**. La dirección se rellena sola (`https://api.githubcopilot.com`). Con Copilot Business o Enterprise puede que tu plan use `https://api.business.githubcopilot.com` o `https://api.enterprise.githubcopilot.com`; si tu empresa usa GHE.com, `https://copilot-api.SUBDOMINIO.ghe.com`.
2. En **Token**, pega un token de GitHub de una cuenta con licencia de Copilot. Lo más directo es el que da `gh auth token` en una terminal con GitHub CLI (empieza por `gho_`). Los tokens personales clásicos (`ghp_`) no funcionan.
3. Pulsa **Ver modelos** y elige uno que use herramientas. Luego **Probar conexión**.

Es la misma API que usan n8n, LiteLLM o Docker para Copilot. GitHub no la publica para otras apps, así que puede cambiar sin aviso, y cada mensaje cuenta para tu cuota de Copilot. Usa una cuenta y un uso que tu empresa permita (D-35).

*Con un servicio compatible con OpenAI* (`/chat/completions` con llamadas a herramientas):

1. Elige **Compatible con OpenAI** y escribe la dirección base, la clave o token y el modelo (o pulsa **Ver modelos**). Por ejemplo:
   - Azure OpenAI o Azure AI Foundry de tu empresa: `https://RECURSO.openai.azure.com/openai/v1`, con la clave del recurso y el nombre del despliegue como modelo.
   - OpenAI: `https://api.openai.com/v1`.
   - Un modelo local con [Ollama](https://ollama.com): `http://localhost:11434/v1`. El token puede ser cualquier texto, y nada sale de tu equipo.
2. Pulsa **Probar conexión**: guarda los datos y envía un mensaje mínimo al modelo.

GitHub Models (`models.github.ai`) se retiró el 30 de julio de 2026; si aún tienes esa dirección, la app lo avisa.

Después, abre el panel con el botón **Asistente** de la barra superior.

**Sobre los tokens**

- Se escriben una sola vez en Ajustes. El backend los guarda en `~/.cadence-plan/settings.json` (en Windows, `C:\Users\<usuario>\.cadence-plan\settings.json`), fuera del proyecto y del repositorio. Para usar otra ubicación: `--settings`/`CADENCE_SETTINGS`.
- El navegador nunca los recibe de vuelta: el campo solo dice "Hay un token guardado". Para cambiarlo, escribe otro. Para borrarlo, pulsa **Quitar token**.
- Nunca los pegues en archivos del proyecto ni los subas al repositorio. Como red de seguridad, `.gitignore` excluye `settings.json`, `.cadence-plan/`, `*.token` y `.env*`.
- Las peticiones usan el proxy del sistema y los certificados raíz de Windows. Si sale un error de certificado, hay que instalar el certificado raíz de la empresa en Windows.

## Dónde se guardan los archivos

- **Guardar** escribe el `.pod` en `./projects/` (configurable). **Guardar como…** pide un nombre dentro de esa carpeta.
- **Descargar .pod** lo baja desde el navegador. **Exportar MS Project XML** genera un MSPDI.
- **Abrir** acepta archivos de `./projects/`, subidas `.pod`, `.mpp` o `.xml` (MS Project, leídos con el `MicrosoftImporter` del motor) y copias de los ejemplos de `openproj_build/resources/samples/`. Los originales nunca se modifican. Un `.mpp` o `.xml` importado se guarda como `.pod`.
- **Copias de recuperación:** cada 60 s, los proyectos con cambios nuevos sin guardar se copian en `./projects/.recuperacion/` y nunca sobre tu archivo. Al cerrar el backend con Ctrl+C se hace una última copia. Guardar o cerrar el proyecto borra su copia. Si el backend se cae, la Cartera muestra "Trabajo sin guardar recuperable": **Recuperar** abre la copia como `Nombre (recuperado).pod` y **Descartar** la borra.
- **Ajustes de las integraciones** (dirección de Jira, endpoint del asistente y sus tokens): en `~/.cadence-plan/settings.json`, fuera del proyecto y del repositorio. El navegador nunca recibe los tokens de vuelta (D-27).
- El motor no admite dos proyectos abiertos con el mismo nombre. Los proyectos nuevos se numeran ("Nuevo proyecto 2"), y abrir el mismo proyecto desde otro archivo da un aviso.

## Compatibilidad de .pod

El backend no tiene formato propio. Para abrir y guardar llama a `ProjectFactory.openProject` y `saveProject` con `LocalFileImporter`, igual que el menú Archivo del escritorio. Para verificarlo:

1. **Tests automáticos:**

   ```bash
   tools/ant.sh -f backend/build.xml test
   ```

   - `PodRoundTripTest.samplesSurviveRoundTrip`: abre cada ejemplo, lo guarda, lo vuelve a abrir y compara tareas (jerarquía, fechas, duraciones, % completado, hitos, ruta crítica, dependencias con tipo y lag, asignaciones con unidades y trabajo, costo, línea base, notas) y recursos. También comprueba la estructura del archivo (serialización Java + sección XML de recuperación) y que lo lea `LocalFileImporter`, la clase que usa el escritorio.
   - `PodRoundTripTest.projectBuiltFromApiSurvivesRoundTrip`: crea un proyecto por la API con resumen, subtareas, dos recursos, asignaciones y una dependencia, y repite la misma comprobación.
   - `LegacySuiteTest`: ejecuta sin cambios el test original `MicrosoftImporterTest`.
   - `UndoTest`, `EngineMessagesTest`, `ImportTest`: deshacer y rehacer, avisos del motor, nombres únicos e importación de `.mpp` y `.xml`.
\1 La redistribución automática pone en serie dos tareas que comparten recurso, en el ejemplo solo retrasa (nunca adelanta ni mueve tareas empezadas), no deja conflictos resolubles y se deshace en un paso.
   - `ViewsTest`: los filtros coinciden con los indicadores calculados por el motor (crítica, hito, resumen…) y cada agrupación reparte todas las tareas de trabajo sin repetir ninguna.
   - `ProjectEditingTest`: cambiar el inicio del proyecto reprograma y se guarda; mover tareas (antes, después, dentro de un resumen) conserva vínculos y asignaciones y se puede deshacer; no se puede mover un resumen dentro de sí mismo; borrar y sangrar varias tareas a la vez.
   - `DataSafetyTest`: el indicador de cambios sin guardar sigue los cambios reales (descargar no cuenta como guardar). Las copias de recuperación solo se escriben si hay cambios nuevos, contienen la edición y desaparecen al guardar o cerrar.
   - `WebMatchesReloadTest`: lo que muestra la web tras editar coincide con lo que calcula el motor al reabrir el `.pod` en otro proceso Java.
   - `CalendarTest`: semana laboral, vacaciones de un recurso, validaciones, deshacer y persistencia. La ida y vuelta de calendarios se comprueba releyendo el `.pod` en **otro proceso Java**, porque los calendarios base viven en memoria compartida.

2. **Con la ventana real del escritorio:**

   ```bash
   tools/ant.sh -f backend/build.xml desktop-check                          # proyecto de ejemplo construido por la API web
   tools/ant.sh -f backend/build.xml desktop-check -Dpod="projects/Mi proyecto.pod"
   ```

   Arranca el ProjectLibre de escritorio (`com.projity.main.Main`, con su GUI Swing) con el archivo, por la misma ruta que Archivo > Abrir. Lee lo que muestra la ventana, lo compara campo a campo con lo que da el backend web y guarda una imagen de las vistas Gantt y Recursos. El resultado de la última ejecución, con las diferencias encontradas y cómo se corrigieron, está en [docs/VERIFICACION-ESCRITORIO.md](docs/VERIFICACION-ESCRITORIO.md).

   También puedes abrirlo a mano (en Windows, separa el classpath con `;`) o con un ProjectLibre instalado:

   ```bash
   java -cp "openproj_build/dist/projectlibre.jar:openproj_build/dist/lib/*:.tools/jaxb/*" com.projity.main.Main "projects/Mi proyecto.pod"
   ```

La comparación es semántica, no byte a byte: el motor reserializa sus objetos y renumera identificadores al cargar, así que dos guardados del mismo proyecto nunca son idénticos a nivel de bytes.

## Funciones de la interfaz

- **Proyecto:** tabla WBS con indentación, expandir y contraer, virtualización y edición en línea (doble clic o F2; Enter confirma; Esc cancela). Teclado: ↑/↓ seleccionar, Insert nueva tarea, Supr borrar, Tab/Mayús+Tab indentar, ←/→ contraer/expandir. **Selección múltiple** con Ctrl+clic y Mayús+clic: borrar, sangrar y mover actúan sobre todas. **Mover tareas** con los botones ↑ ↓, Alt+Mayús+↑/↓, o arrastrando el número de fila (antes, después o dentro de un resumen). Los vínculos y las asignaciones se conservan. **Recursos…** abre un selector con casillas y % de unidades, y permite crear un recurso sin salir del diálogo. Chips de vista: **Entrada**, **Esfuerzo**, **Seguimiento**, **Línea base** (barra gris de línea base), **Costo** y **Uso** (filas de asignación). Los nombres largos se editan en un cuadro ancho que se ajusta al texto, y el ancho de cada columna se cambia arrastrando el borde de su cabecera (doble clic lo restablece; se recuerda en el navegador).
- **Esfuerzo:** trabajo (horas) junto a la duración, dedicación, tipo de tarea (unidades fijas, duración fija o trabajo fijo) y "condicionada por el esfuerzo", todo editable. El motor reparte el trabajo entre las asignaciones y, según el tipo de tarea, cambia la duración o las unidades, como el formulario de tarea del escritorio. El trabajo solo se indica en tareas con recursos (D-30). En las tareas condicionadas por el esfuerzo, cambiar los recursos mantiene el trabajo: quitarlos alarga la duración y, sin ninguno, la tarea vuelve a la duración que tenía (D-41).
- **Seguimiento** (barra lateral): dónde está el plan a la fecha de estado, que se cambia en la misma vista. Muestra avance real frente al esperado (con la línea base si la hay), índice de plazo, fin previsto frente a la línea base, tareas vencidas y trabajo hecho. Incluye la **curva S** de trabajo acumulado (plan actual, línea base y real, con tooltip y vista de tabla), el **avance por fase** con una marca de lo esperado a la fecha, y listas de vencidas, de las que deberían haber empezado, de las próximas 2 semanas y de los próximos hitos. Cada tarea se abre en el proyecto. Las curvas y el valor ganado los calcula el motor (D-32). Si el plan tiene tareas de Jira, **Actualizar desde Jira…** trae su estado y sus horas cargadas (D-34).
- **Riesgo** (barra lateral): puntos débiles del cronograma a la fecha de estado. Los clasifica en alto (fechas límite incumplidas, tareas vencidas), medio (desvío frente a la línea base, recursos sobreasignados, ruta crítica, tareas sin persona) y bajo (menos de 3 días de margen, sin predecesoras o sucesoras, fechas fijadas por restricciones, tareas de más de 20 días). Cada tarea se abre en el proyecto (D-36).
- **Mi trabajo** (barra lateral): eliges quién eres entre los recursos de los proyectos abiertos y ves tus tareas de todos ellos: vencidas, en curso, próximas 2 semanas, más adelante y terminadas. El avance se edita ahí mismo (Ctrl+Z lo deshace en su proyecto). El nombre elegido se recuerda en el navegador y lo usa el filtro **Mis tareas** de la vista Proyecto (D-36).
- **Mi equipo** (barra lateral): carga semanal de cada persona sumando todos los proyectos abiertos, como % de su capacidad, con las semanas sobreasignadas marcadas. Al pulsar una semana se ven las tareas que la llenan. Los escenarios no cuentan (D-36).
- **Filtros extra** en la vista Proyecto: **Mis tareas** y **Activas entre dos fechas**. En la vista **Esfuerzo**, la columna **Calendario** da a una tarea un calendario propio (por ejemplo, 24 horas).
- **Ayuda en pantalla:** casi todos los botones, columnas, indicadores y barras del Gantt explican qué hacen al pasar el ratón o al enfocarlos con el teclado. Las etiquetas con subrayado punteado tienen explicación (D-33).
- **Exportar a PDF** (Archivo > Exportar a PDF…): un informe con las cifras clave, el cronograma simplificado (por fases, hasta un nivel o completo, con hitos, ruta crítica y línea base), la lista de hitos y el plan detallado, en A4, A3 o Carta apaisado. Se guarda con la impresora «Guardar como PDF» del navegador (D-31).
- **Filtros y agrupación:** los mismos filtros (tareas críticas, hitos, en curso, desplazadas, con sobrecosto, que empiezan esta semana…) y agrupaciones (crítica/no crítica, duración, recursos, completas/incompletas) que define el motor para el Gantt de escritorio, con sus nombres. Además: búsqueda por nombre o número (sin tildes ni mayúsculas) y filtro por recurso. Al filtrar se mantiene la jerarquía: los resúmenes que contienen tareas coincidentes aparecen atenuados como contexto. Los grupos se contraen y se ven también como franja en el Gantt.
- **Redistribución:** botón **Redistribuir ahora** (todos los recursos o uno): borra los retrasos anteriores y retrasa las tareas de menor precedencia hasta que ningún recurso esté sobreasignado. Conserva las tareas empezadas y las de mayor prioridad, y avisa del nuevo fin del proyecto y de los días que no tienen solución. Es un solo paso que se puede deshacer, y las fechas las sigue calculando el motor (D-24). A mano: chip "Redistribución" con la columna "Retraso de redistribución" editable (por ejemplo "3ed" = 3 días transcurridos). El motor reprograma la tarea con ese retraso. Un aviso indica qué recursos están sobreasignados y en cuántas tareas, las tareas afectadas llevan ⚠, los recursos un punto rojo, y hay un filtro "Con recursos sobreasignados". "Quitar redistribución" pone todos los retrasos a cero en un solo paso que se puede deshacer.
- **Información del proyecto** (clic en las fechas de la cabecera o Archivo > Información del proyecto): nombre, fecha de inicio, fecha de estado, responsable y notas. Cambiar el inicio reprograma el proyecto.
- **Gantt:** barras redondeadas, resúmenes, hitos, ruta crítica en rojo, % completado, flechas FS/SS/FF/SF, marcador de hoy, 6 niveles de zoom. Arrastrar una barra mueve la tarea (el motor crea la restricción "Iniciar no antes del"). Arrastrar el borde derecho cambia el fin. **Vincular arrastrando** desde el círculo que aparece a la derecha de una barra hasta otra tarea crea un vínculo Fin → Comienzo. Clic en una flecha abre el vínculo para cambiar el tipo o la demora, o para borrarlo.
- **Recursos:** tabla editable (nombre, iniciales, grupo, capacidad, tasas) e histograma de carga frente a capacidad del calendario, calculado por el motor. En la vista Proyecto hay un panel inferior con el histograma alineado al Gantt.
- **Calendarios:** calendario del proyecto, calendarios base (crear como copia, renombrar) y el calendario de cada recurso (basado en un calendario base). Las tareas con recursos siguen el calendario de sus recursos: si al importar un .pod los recursos usan la semana interna del motor, o un calendario base al que le faltan feriados del calendario del proyecto, el calendario del proyecto lo avisa y ofrece basarlos en él en un paso (D-29, D-40). Al abrir un archivo, los feriados guardados a una hora distinta de medianoche (que se veían en la lista pero el motor no aplicaba) pasan a contar, y un aviso dice cuáles (D-40). Se edita la semana laboral (laborable, no laborable o hasta 5 tramos horarios por día) y las excepciones por rango de fechas desde una vista de mes (vacaciones, festivos, jornadas especiales). Cada cambio reprograma el proyecto al momento y se puede deshacer.
- **Escenarios** (Archivo > Nuevo escenario…): una copia del plan con cambios de recursos (capacidad, reasignar, quitar) y redistribución opcional. **Comparar** muestra el fin, el costo, el trabajo y las tareas que cambian frente al plan base. El Gantt del escenario marca las tareas nuevas y la posición en el plan base. **Adoptar como plan** o **Descartar** (D-25).
- **Jira** (barra lateral, **solo lectura**): las fechas del plan frente a las de sus tickets, sin cambiar el plan: fechas distintas, tareas en las que pasaron días, tickets sin fecha o no encontrados y los del roadmap que no están en el plan, que se pueden importar (D-38).
- **Importar de Jira** (Archivo > Importar de Jira…, Jira Data Center / Server o Cloud, **solo lectura**): una épica con sus incidencias o una consulta JQL, vista previa de lo que cada incidencia haría en el plan y una importación que es un solo paso de deshacer. Las de una épica van dentro de su placeholder en el roadmap o de una fase nueva, y no empiezan antes que él; el fin del placeholder queda como fecha límite de la fase, marcada en el Gantt y vigilada por Riesgo (D-43). Más adelante, la sección Jira avisa qué cambió en cada épica del plan (nuevas, cerradas, otros cambios, las que ya no están) y «Traer cambios…» lo aplica con vista previa (D-44). Cada tarea lleva la clave de su incidencia, así que importar otra vez actualiza en lugar de duplicar (D-26, D-42).
- **Asistente** (botón ✦ Asistente; funciona con tu licencia de GitHub Copilot o con un servicio compatible con OpenAI, como Azure OpenAI u Ollama; ver D-35): pide cambios con tus palabras. Por ejemplo: "tenemos estas 5 tareas refinadas, asígnalas a Juan entre el 12 y el 30 de enero y adapta el plan". El asistente usa las mismas acciones que la app y el motor calcula las fechas. Lo prepara en una copia: ves la lista de cambios, la comparación y el Gantt, y lo ajustas con más mensajes. **Aplicar al plan** lo trae como un solo paso que Ctrl+Z deshace entero, y **Descartar** no toca el plan (D-27).
- **Cartera:** proyectos abiertos, carpeta de proyectos, ejemplos y subida de archivos.
- **Protección del trabajo:** el punto junto al nombre del archivo indica cambios sin guardar (descargar no cuenta como guardar). Cerrar un proyecto con cambios pregunta antes, y cerrar la pestaña del navegador también. Además hay copias de recuperación automáticas (ver arriba).
- **Deshacer/rehacer** (↶ ↷, Ctrl+Z, Ctrl+Y o Ctrl+Mayús+Z, y el menú Archivo con el nombre de la acción). Cada acción web es un paso, aunque toque tareas y recursos a la vez. Usa los `UndoController` del motor y guarda hasta 100 pasos por proyecto.
- **Avisos del motor:** lo que en el escritorio sería un diálogo aparece como aviso. Las confirmaciones (por ejemplo, "¿esta tarea puede comenzar antes del inicio del proyecto?") el motor las acepta solo, la web lo dice y se pueden deshacer.
- Tema claro y oscuro (se recuerda en el navegador). Diseño probado con zoom del navegador al 100, 150 y 200 %.

## Limitaciones conocidas

- **Riesgo** analiza el cronograma con reglas fijas; no es un registro de riesgos, porque el motor no los modela. **Mi trabajo** y **Mi equipo** reconocen a una persona por su nombre de recurso: no hay cuentas ni servidor de recursos compartido, así que dos personas con el mismo nombre se suman como una (D-36).
- Las **confirmaciones** del motor no se preguntan antes: se aplican con la respuesta por defecto del modo sin GUI (Aceptar / No), y la web lo avisa después para poder deshacer (D-05, D-13).
- Los **calendarios base se comparten** entre todos los proyectos abiertos en el backend, igual que en el escritorio: editar "Estándar" afecta a cada proyecto abierto que lo use.
- Con una agrupación activa no se puede cambiar la sangría (la estructura EDT no se ve).
- La **redistribución automática es propia de Cadence Plan** (el original no la tiene): una heurística día a día, no un optimizador. No divide tareas ni cambia unidades, y un día en que una sola tarea supera la capacidad se informa sin resolverse (D-24).
- No hay web para: vistas PERT/RBS, informes, subproyectos, campos personalizados. Siguen disponibles en el motor y en el escritorio.
- **Mover tareas** usa cortar y pegar del motor, como el escritorio, porque `NodeModel.move` pierde las dependencias. Las tareas movidas reciben un identificador interno nuevo y la selección las sigue (D-20). Con una agrupación activa no se puede mover ni sangrar.
- Los vínculos creados arrastrando son Fin → Comienzo sin demora: el tipo se cambia después, con clic en la flecha.
- El selector de recursos compone el mismo texto que la columna "Nombres de recursos" del escritorio (`Ana[50%];Luis`). Un recurso con `;` o corchetes en el nombre puede confundir al motor; el diálogo lo avisa.
- Las copias de recuperación se escriben cada 60 s. Si el proceso muere de golpe (corte de luz, `kill -9`) se pueden perder los cambios del último minuto.
- El historial de deshacer vive en memoria: se pierde al cerrar el proyecto o reiniciar el backend, igual que en el escritorio.
- Los textos de duración y tasas salen con los formatos del motor según el locale de la JVM (por ejemplo, "5 days" en inglés con locale `es`, igual que en el escritorio).
- El **escritorio original** compila con JDK 21, pero para ejecutarlo en Java 11+ hay que añadir `.tools/jaxb/*` al classpath (ver el comando de arriba). Su empaquetado nativo (`rpm`, `deb`, `wix`, `mac`) no se ha probado.
- Edición concurrente: un único usuario local. No hay bloqueo de archivos entre varias pestañas.
- **Escenarios:** una tarea movida dentro de un escenario aparece en la comparación como quitada y nueva (mover es cortar y pegar, D-20).
- **Jira:** solo lectura. Data Center / Server (token personal o usuario y contraseña) y Cloud (correo y token de API). El inicio de sesión único (SSO) por navegador no se admite: hace falta un token o una contraseña que Jira acepte por su API. No hay jerarquía de épicas ni puntos de historia, las estimaciones se redondean a horas enteras y no se admiten proxies con PAC (D-26, D-38). La parte de Cloud se probó contra la documentación de su API, no contra un Jira Cloud real.
- **Asistente:** envía al modelo los datos del plan abierto (nombres, fechas, recursos). Su calidad depende del modelo configurado, y la conversación se pierde al reiniciar el backend. Si editas a mano el plan o la propuesta mientras está abierta, "Aplicar" se rechaza: descártala y vuelve a pedirla (D-27).

## Estructura

```
backend/            servidor Javalin (org.cadenceplan.engine / .server) y tests
web/                SPA React + Vite
tools/              wrapper de Ant, bootstrap de dependencias, helpers de scripts
docs/               AUDIT.md, DECISIONS.md
openproj_*/ projectlibre_*/   código original (CPAL); solo Alert.java tiene un cambio (D-13)
projects/           carpeta de trabajo por defecto (ignorada por git)
```

## Licencia

El código original y sus modificaciones están bajo la CPAL 1.0. Ver `openproj_build/license/`. El código nuevo de `backend/`, `web/` y `tools/` se distribuye en este fork bajo los mismos términos, con las obligaciones de atribución de [NOTICE.md](NOTICE.md).
