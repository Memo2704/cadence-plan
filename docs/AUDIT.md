# Auditoría del repositorio original

Fecha: 2026-11-05 · Base: `smartqubit/projectlibre`, commit `d0da96e` (rama `master`), versión declarada 1.6.2.

## 1. Licencia

- Todo el código Java de `openproj_*` y `projectlibre_*` está bajo la **Common Public Attribution License 1.0 (CPAL)**. El texto completo está en `openproj_build/license/license.rtf` y cada archivo trae su cabecera.
- Hay dos atribuciones (anexo B), una por autor original:
  - Projity, Inc. (2006–2008): frase *"Powered by OpenProj, an open source solution from Projity"* y logo `openproj_logo.png`, de al menos 100×25 px, enlazado a http://www.projity.com.
  - ProjectLibre, Inc. (2012): frase *"ProjectLibre, the updated version of OpenProj"* y logo `projectlibre-logo.png`, de al menos 144×31 px, enlazado a http://www.projectlibre.com, **encima** del logo de OpenProj.
- La CPAL exige que ambos logos aparezcan **en cada pantalla de la interfaz**, arriba a la izquierda junto al menú Archivo, también en "Larger Works" y en uso por red. Esto entra en conflicto con la regla del encargo de no reutilizar logos. La resolución está en `DECISIONS.md` (D-01).
- Las bibliotecas de terceros (`openproj_contrib/lib`) tienen sus propias licencias, listadas en `openproj_build/license/third-party/`.

## 2. Sistema de build

| Aspecto | Hallazgo |
|---|---|
| Herramienta | **Apache Ant**. No hay Maven ni Gradle. |
| Build principal | `openproj_build/build.xml` (target por defecto `dist`). Primero llama a `openproj_contrib/build.xml`, que empaqueta las bibliotecas de terceros en `openproj-contrib.jar`, `openproj-script.jar` y `openproj-reports.jar`. Después compila **todos los módulos en una única invocación de javac**: `projectlibre_core`, `openproj_core`, `openproj_ui`, `openproj_reports`, `projectlibre_exchange` y `openproj_exchange`. |
| Builds por módulo | Existen `openproj_core/build.xml` y `openproj_exchange/build.xml`, pero el empaquetado oficial no los usa. |
| Dependencias | JARs versionados en `openproj_contrib/lib` y `ant-contrib-1.jar` en `openproj_contrib/ant-lib`. |
| Versión de Java | `source="1.5" target="1.5"`; `jvm_name=jdk1.7.0_45` para empaquetar. |
| Salida | `openproj_build/dist/projectlibre.jar` (Main-Class `com.projity.main.Main`) y `dist/lib/*.jar`. |
| Tests | Solo `openproj_exchange/src/test/com/projity/exchange/MicrosoftImporterTest.java` (JUnit 3). **Ningún target lo ejecuta** y depende de una sesión inicializada por la GUI. |

### ¿Compila tal cual?

**No, con un JDK actual.** Probado con Temurin 21.0.13:

1. `error: Source option 5 is no longer supported. Use 8 or later.` (javac ≥ 9 no acepta 1.5).
2. Los fuentes están en ISO-8859-1 (caracteres `©` en las cabeceras). Desde JDK 18 javac asume UTF-8, y eso da `unmappable character (0xA9)`.
3. Más de 7.500 errores `cannot find symbol` en `javax.xml.bind.*`: JAXB salió del JDK en la versión 11 y lo usan las clases de esquema MSPDI de `projectlibre_exchange` (`net.sf.mpxj.mspdi.schema`).

Ninguno de los tres requiere tocar código Java. Corrección mínima (commit `b348c61`): en los cuatro `build.xml`, `source`, `target` y `encoding` pasan a ser propiedades (`javac.source=1.8`, `javac.encoding=ISO-8859-1`), y el classpath de compilación incluye JAXB 2.3 (espacio de nombres `javax`), descargado y verificado por `tools/bootstrap`. Con eso, `openproj_build` → `ant dist` genera `projectlibre.jar` sin errores.

## 3. Formato .pod: clases que lo leen y escriben

El `.pod` tiene dos partes:

1. **Serialización Java** (`ObjectOutputStream`): la cadena de versión `"1.0.0"` seguida de un `com.projity.server.data.DocumentData`, que es el grafo de proyecto, tareas, recursos, asignaciones, dependencias, calendarios y líneas base.
2. Un separador `@@@@@@@@@@ProjectLibreSeparator_MSXML@@@@@@@@@@` seguido del **mismo proyecto en MS Project XML (MSPDI)**. Sirve de copia de recuperación cuando la serialización Java no carga, por ejemplo entre versiones.

| Clase | Módulo | Papel |
|---|---|---|
| `com.projity.exchange.LocalFileImporter` | openproj_core | **Lee y escribe `.pod` en modo standalone.** `importFile()` deserializa y, si falla, recupera desde el XML. `exportFile()` escribe las dos partes. |
| `com.projity.server.data.DataUtil` / `Serializer` | openproj_core | Convierten entre el modelo (`Project`) y los DTO serializables (`DocumentData`, `ProjectData`, `TaskData`…). |
| `com.projity.exchange.MicrosoftImporter` | openproj_exchange | Lee y escribe MSPDI XML y MPP mediante MPXJ. Genera la sección XML del `.pod` y sirve para "Guardar como XML". |
| `com.projity.exchange.ServerLocalFileImporter` | openproj_exchange | Variante para el modo servidor (no standalone). |
| `com.projity.session.LocalSession` | openproj_core | Constantes de importadores (`LOCAL_PROJECT_IMPORTER`, `MICROSOFT_PROJECT_IMPORTER`) y jobs de carga y guardado. |

## 4. Punto de entrada del modelo

- **`com.projity.pm.task.ProjectFactory`**: `createProject(CreateOptions)`, `openProject(LoadOptions)`, `saveProject(Project, SaveOptions)`, `doRemoveProject`. El escritorio llama a estos métodos desde `GraphicManager` (`openproj_ui`, sobre la línea 1919 para `.pod`).
- **`com.projity.pm.task.Project`**: proyecto, `getTaskOutline()` (un `NodeModel` con la jerarquía WBS), `getResourcePool().getResourceOutline()` y `recalculate()`.
- **Edición**: la hoja de cálculo del escritorio (`SpreadSheetModel.setValueAt`) usa `NodeModel.setFieldValue` y `replaceImplAndSetFieldValue`. Para insertar, borrar e indentar, `ViewNodeModelCache` usa `newNode`, `remove` y `getHierarchy().indent`. Los campos se resuelven con `Configuration.getFieldFromId("Field.xxx")`, cuyas definiciones están en `configuration.xml`. Su formato y parseo es el mismo que ve el usuario.
- **Cálculo**: ruta crítica y fechas (`com.projity.pm.scheduling`), nivelación, costeo (`com.projity.pm.costing`) y trabajo distribuido en el tiempo (`Assignment.work(start, end)` y `ResourceImpl.work(start, end)`). Todo se dispara por eventos al cambiar campos.

## 5. Acoplamiento con Swing (riesgos para un uso sin interfaz)

- El arranque lo hacen `com.projity.main.Main` y `StartupFactory`, junto con la GUI. Para headless basta con: `Environment.setStandAlone(true)`, `Init.initialize()` y `SessionFactory.getInstance().setJobQueue(new JobQueue(...))`.
- `JobQueue.getProgressMonitor` busca un `JFrame` por reflexión. Se desactiva con `Environment.setVisible(false)`.
- `com.projity.util.Alert` abre `JOptionPane` (por ejemplo `Task.setStart` pide confirmación si la tarea empieza antes que el proyecto). Con `Environment.setBatchMode(true)` los avisos van al log y las confirmaciones devuelven OK.
- Las tareas de los jobs con `addSwingRunnable` se ejecutan en el hilo de eventos AWT. Eso funciona en modo `java.awt.headless=true`.
- El modelo no es thread-safe: el backend serializa todas las llamadas con un único lock.

## 6. Otros hallazgos

- Los filtros, ordenaciones y agrupaciones de `view.xml` son fórmulas Groovy que el motor compila en tiempo de ejecución con Groovy 1.0 y ASM 2.2 (`openproj_contrib/lib/groovy`). Esa versión no funciona en Java 8+ (ver DECISIONS D-17).

- Ejemplos `.pod` en `openproj_build/resources/samples/` (3 archivos). Se usan como datos de test.
- Los textos de la interfaz salen de `com/projity/strings/*.properties`, con varios idiomas. Algunos formatos, como las duraciones, siguen en inglés aunque el locale sea `es`. Es comportamiento del motor original.
- Las fechas se guardan como "hora de pared en GMT" (por ejemplo, 08:00 GMT es el inicio de jornada). Por eso la web las muestra en UTC.
