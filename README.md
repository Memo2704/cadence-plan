# Cadence Plan

Interfaz web para planificar proyectos sobre el motor de **ProjectLibre / OpenProj**. El backend Java se arranca desde la terminal y la aplicación se usa en el navegador. Lee y escribe archivos `.pod` con las mismas clases que la versión de escritorio.

> **Es un fork.** Cadence Plan deriva de [smartqubit/projectlibre](https://github.com/smartqubit/projectlibre), una copia del código de ProjectLibre 1.6.2, que a su vez actualiza OpenProj de Projity. No está afiliado ni respaldado por ProjectLibre, Inc. ni por Projity, Inc. El código original se distribuye bajo la **CPAL 1.0**. Ver [NOTICE.md](NOTICE.md) y [docs/DECISIONS.md](docs/DECISIONS.md) (D-01).

## Qué cambió respecto al original

| Área | Cambio |
|---|---|
| `openproj_*`, `projectlibre_*` | `build.xml` y `build.properties`: `source/target=1.8`, `encoding=ISO-8859-1` y JAXB en el classpath, para compilar con JDK actuales. Un único cambio en Java: un observador opcional en `com.projity.util.Alert` para que la web reciba los avisos del motor. Sin observador, el comportamiento del escritorio es idéntico (D-13). Ningún algoritmo modificado. |
| `backend/` | Nuevo servidor HTTP (Javalin) que expone el motor por REST. Incluye tests de ida y vuelta de `.pod`. |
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

Opciones del backend (flag o variable de entorno): `--host`/`CADENCE_HOST` (por defecto `127.0.0.1`), `--port`/`CADENCE_PORT` (`8080`), `--projects`/`CADENCE_PROJECTS` (`./projects`), `--static`/`CADENCE_STATIC` (carpeta del frontend compilado) y `--samples`/`CADENCE_SAMPLES`.

## Dónde se guardan los archivos

- **Guardar** escribe el `.pod` en `./projects/` (configurable). **Guardar como…** pide un nombre dentro de esa carpeta.
- **Descargar .pod** lo baja desde el navegador. **Exportar MS Project XML** genera un MSPDI.
- **Abrir** acepta archivos de `./projects/`, subidas `.pod`, `.mpp` o `.xml` (MS Project, leídos con el `MicrosoftImporter` del motor) y copias de los ejemplos de `openproj_build/resources/samples/`. Los originales nunca se modifican. Un `.mpp` o `.xml` importado se guarda como `.pod`.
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
   - `LevelingTest`: el informe de sobreasignación solo señala tareas del recurso afectado, el retraso mueve la tarea, se guarda en el `.pod`, "Quitar redistribución" restaura y se puede deshacer.
   - `ViewsTest`: los filtros coinciden con los indicadores calculados por el motor (crítica, hito, resumen…) y cada agrupación reparte todas las tareas de trabajo sin repetir ninguna.
   - `CalendarTest`: semana laboral, vacaciones de un recurso, validaciones, deshacer y persistencia. La ida y vuelta de calendarios se comprueba releyendo el `.pod` en **otro proceso Java**, porque los calendarios base viven en memoria compartida.

2. **Manual, con la app de escritorio:** guarda un proyecto desde la web y ábrelo en ProjectLibre 1.6.x:

   ```bash
   java -cp "openproj_build/dist/projectlibre.jar:openproj_build/dist/lib/*:.tools/jaxb/*" com.projity.main.Main "projects/Mi proyecto.pod"
   ```

   En Windows, separa el classpath con `;`. También puedes abrirlo con un ProjectLibre instalado.

La comparación es semántica, no byte a byte: el motor reserializa sus objetos y renumera identificadores al cargar, así que dos guardados del mismo proyecto nunca son idénticos a nivel de bytes.

## Funciones de la interfaz

- **Proyecto:** tabla WBS con indentación, expandir y contraer, virtualización y edición en línea (doble clic o F2; Enter confirma; Esc cancela). Teclado: ↑/↓ seleccionar, Insert nueva tarea, Supr borrar, Tab/Mayús+Tab indentar, ←/→ contraer/expandir. Chips de vista: **Entrada**, **Seguimiento**, **Línea base** (barra gris de línea base), **Costo** y **Uso** (filas de asignación).
- **Filtros y agrupación:** los mismos filtros (tareas críticas, hitos, en curso, desplazadas, con sobrecosto, que empiezan esta semana…) y agrupaciones (crítica/no crítica, duración, recursos, completas/incompletas) que define el motor para el Gantt de escritorio, con sus nombres. Además: búsqueda por nombre o número (sin tildes ni mayúsculas) y filtro por recurso. Al filtrar se mantiene la jerarquía: los resúmenes que contienen tareas coincidentes aparecen atenuados como contexto. Los grupos se contraen y se ven también como franja en el Gantt.
- **Redistribución (manual):** chip "Redistribución" con la columna "Retraso de redistribución" editable (por ejemplo "3ed" = 3 días transcurridos). El motor reprograma la tarea con ese retraso. Un aviso indica qué recursos están sobreasignados y en cuántas tareas, las tareas afectadas llevan ⚠, los recursos un punto rojo, y hay un filtro "Con recursos sobreasignados". "Quitar redistribución" pone todos los retrasos a cero en un solo paso que se puede deshacer.
- **Gantt:** barras redondeadas, resúmenes, hitos, ruta crítica en rojo, % completado, flechas FS/SS/FF/SF, marcador de hoy, 6 niveles de zoom. Arrastrar una barra mueve la tarea (el motor crea la restricción "Iniciar no antes del"). Arrastrar el borde derecho cambia el fin.
- **Recursos:** tabla editable (nombre, iniciales, grupo, capacidad, tasas) e histograma de carga frente a capacidad del calendario, calculado por el motor. En la vista Proyecto hay un panel inferior con el histograma alineado al Gantt.
- **Calendarios:** calendario del proyecto, calendarios base (crear como copia, renombrar) y el calendario de cada recurso (basado en un calendario base). Se edita la semana laboral (laborable, no laborable o hasta 5 tramos horarios por día) y las excepciones por rango de fechas desde una vista de mes (vacaciones, festivos, jornadas especiales). Cada cambio reprograma el proyecto al momento y se puede deshacer.
- **Cartera:** proyectos abiertos, carpeta de proyectos, ejemplos y subida de archivos.
- **Deshacer/rehacer** (↶ ↷, Ctrl+Z, Ctrl+Y o Ctrl+Mayús+Z, y el menú Archivo con el nombre de la acción). Cada acción web es un paso, aunque toque tareas y recursos a la vez. Usa los `UndoController` del motor y guarda hasta 100 pasos por proyecto.
- **Avisos del motor:** lo que en el escritorio sería un diálogo aparece como aviso. Las confirmaciones (por ejemplo, "¿esta tarea puede comenzar antes del inicio del proyecto?") el motor las acepta solo, la web lo dice y se pueden deshacer.
- Tema claro y oscuro (se recuerda en el navegador). Diseño probado con zoom del navegador al 100, 150 y 200 %.

## Limitaciones conocidas

- **Riesgo, Mi trabajo y Mi equipo** son marcadores: el motor no modela riesgos y no hay usuarios ni servidor de recursos (D-11).
- Las **confirmaciones** del motor no se preguntan antes: se aplican con la respuesta por defecto del modo sin GUI (Aceptar / No), y la web lo avisa después para poder deshacer (D-05, D-13).
- Los **calendarios base se comparten** entre todos los proyectos abiertos en el backend, igual que en el escritorio: editar "Estándar" afecta a cada proyecto abierto que lo use.
- La API acepta un calendario propio por tarea (`calendar` en `PATCH /tasks/{uid}`), pero la tabla WBS todavía no tiene columna para él.
- Con una agrupación activa no se puede cambiar la sangría (la estructura EDT no se ve). Los filtros "Mis tareas" (requiere servidor) y "Rango de fechas" (requiere parámetros) no están en la web.
- **No hay redistribución automática:** el original tampoco la tiene. Su diálogo está comentado en el código y la acción del menú no hace nada. Ver DECISIONS D-18.
- No hay web para: vistas PERT/RBS, informes, subproyectos, campos personalizados. Siguen disponibles en el motor y en el escritorio.
- El historial de deshacer vive en memoria: se pierde al cerrar el proyecto o reiniciar el backend, igual que en el escritorio.
- Los textos de duración y tasas salen con los formatos del motor según el locale de la JVM (por ejemplo, "5 days" en inglés con locale `es`, igual que en el escritorio).
- El **escritorio original** compila con JDK 21, pero para ejecutarlo en Java 11+ hay que añadir `.tools/jaxb/*` al classpath (ver el comando de arriba). Su empaquetado nativo (`rpm`, `deb`, `wix`, `mac`) no se ha probado.
- Edición concurrente: un único usuario local. No hay bloqueo de archivos entre varias pestañas.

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
