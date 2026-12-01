# Verificación con la aplicación de escritorio

Requisito: un `.pod` guardado desde la web debe abrirse en la versión original **sin pérdida de datos**.

## Cómo se comprobó

```bash
tools/ant.sh -f backend/build.xml desktop-check
```

En Windows, `tools\ant.cmd -f backend\build.xml desktop-check`. Con `-Dpod=ruta\al\archivo.pod` se comprueba cualquier otro archivo.

1. **`BuildSample`** construye un proyecto con las mismas operaciones que usa la web:
   - fases con subtareas, hitos, un vínculo FS+2d y otro SS+5d;
   - dos recursos con tasa, iniciales y grupo, uno con capacidad del 50 %;
   - asignaciones con unidades parciales, % completado, una nota y un retraso de redistribución;
   - un calendario base nuevo con el viernes corto, asignado al proyecto, y vacaciones de un recurso.

   El resultado se guarda como `.pod`.
2. **`DesktopCheck`** arranca la **aplicación de escritorio original** (ProjectLibre 1.6.2 compilado desde este repositorio) con ese archivo, igual que un doble clic. Recorre `Main`, `StartupFactory.doStartupAction` y `GraphicManager.loadLocalDocument`, el mismo método que *Archivo > Abrir*. Cuando termina de cargar, vuelca lo que tiene el modelo del escritorio y pinta su ventana. En ese proceso no se carga código del backend.
3. **`Compare`** abre el mismo archivo con el backend y compara campo por campo:
   - por tarea: fechas, duración, predecesoras, recursos, asignaciones (unidades y trabajo), % completado, retraso, notas, hito, resumen, crítica, costo y trabajo;
   - por recurso: iniciales, grupo, capacidad, tasa y costo.

   Termina con error si hay alguna diferencia.

## Resultado (2026-12-01)

**133 campos idénticos y una diferencia explicada.**

| Vista de Gantt del escritorio | Recursos en el escritorio |
|---|---|
| ![Gantt](verificacion/desktop-gantt.png) | ![Recursos](verificacion/desktop-resources.png) |

### Diferencia explicada: % completado de las tareas resumen

El motor calcula el % completado de un resumen sumando % × duración sobre las *hojas* del esquema de tareas. La GUI de escritorio inserta las filas de asignación en ese esquema para sus vistas de uso. Por eso una tarea con dos recursos pesa el doble y la cifra sale más baja: en la muestra, web 15,7 % frente a escritorio 9,5 %.

Es un valor calculado, no un dato guardado. El % completado de las tareas que lo componen es idéntico. La web usa el criterio habitual (cada tarea pondera una vez por su duración, como MS Project). `Compare` lo informa como `INFO` solo en ese caso exacto.

## Errores que encontró esta verificación (corregidos)

1. **Retrasos con el calendario anterior.** Al cambiar el calendario de un proyecto que ya tenía vínculos con demora, la web seguía mostrando las fechas calculadas con el calendario anterior hasta reabrir el archivo. El escritorio, al abrir, recalculaba bien: la web marcaba "Desarrollo" el lunes a las 14:20 y el escritorio a las 16:20. Ahora cada cambio de calendario invalida los calendarios de tareas y recursos y ejecuta el recálculo completo del motor (`Project.recalculate()`, el botón *Actualizar* del escritorio). Test: `WebMatchesReloadTest`.
2. **Tasas sin unidad.** Al escribir `30` como tasa de un recurso de trabajo, el motor la guardaba **sin unidad de tiempo** y los costos salían disparatados (≈ 4 300 millones). Lo mismo pasaba en el escritorio con ese archivo. Ahora un número sin `/` recibe la unidad por defecto del motor (`30/hora`). Test: `WebMatchesReloadTest`.

## Límites de esta verificación

- La aplicación de escritorio es la compilada desde este repositorio con JDK 21, no un ProjectLibre instalado.
- Se comprobó en Windows 11. El arranque muestra una ventana durante unos segundos.
- Se comparan los datos que el escritorio carga y calcula. Las vistas PERT/RBS e informes no se revisaron.
