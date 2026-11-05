# Avisos y atribución

Cadence Plan es un fork del código fuente de ProjectLibre publicado en https://github.com/smartqubit/projectlibre.

## Código original (Covered Code, CPAL 1.0)

The contents of the `openproj_*` and `projectlibre_*` directories are subject to the
Common Public Attribution License Version 1.0 (the "License"); you may not use them except
in compliance with the License. The License text is in `openproj_build/license/license.rtf`.

**Attribution Information (Projity):**
Attribution Copyright Notice: Copyright © 2006, 2007, 2008 Projity, Inc.
Attribution Phrase: Powered by OpenProj, an open source solution from Projity.
Attribution URL: http://www.projity.com
Graphic Image: `openproj_logo.png`

**Attribution Information (ProjectLibre):**
Attribution Copyright Notice: Copyright © 2012 ProjectLibre, Inc.
Attribution Phrase: ProjectLibre, the updated version of OpenProj
Attribution URL: http://www.projectlibre.com
Graphic Image: `projectlibre-logo.png`

Como exige el anexo B, la interfaz web muestra los dos logos arriba a la izquierda de cada pantalla, junto al menú Archivo. Cada uno enlaza a su URL de atribución (ver `web/src/components/Sidebar.tsx` y `docs/DECISIONS.md` D-01). Los avisos de copyright de cada archivo original se conservan intactos.

"ProjectLibre" y "OpenProj" son marcas de sus respectivos titulares. Aquí solo se usan para cumplir la atribución obligatoria; Cadence Plan no está afiliado a ellos.

## Modificaciones del fork

- `openproj_build`, `openproj_contrib`, `openproj_core`, `openproj_exchange`: `build.xml` y `build.properties` ajustados para compilar con JDK modernos.
- `openproj_core/src/com/projity/util/Alert.java`: observador opcional de avisos (Cadence Plan, 2026). Sin efecto si no se registra ninguno.
- Código nuevo: `backend/`, `web/`, `tools/`, `docs/`, `dev.*`, `run.*`.

## Dependencias añadidas (descargadas, no versionadas)

Las versiones exactas y sus SHA-1 están en `tools/deps.txt`.

| Componente | Licencia |
|---|---|
| Apache Ant 1.10 | Apache-2.0 |
| JUnit 4.13 / Hamcrest 1.3 | EPL-1.0 / BSD-3-Clause |
| JAXB API y runtime 2.3 (Eclipse/Jakarta), Jakarta Activation | EDL-1.0 (BSD-3-Clause) |
| Javalin 6 | Apache-2.0 |
| Eclipse Jetty 11 | EPL-2.0 / Apache-2.0 |
| Jackson 2.18 | Apache-2.0 |
| SLF4J 2.0 | MIT |
| Kotlin stdlib 1.9 | Apache-2.0 |
| React 18, Vite 5, TypeScript 5 (frontend) | MIT / MIT / Apache-2.0 |
