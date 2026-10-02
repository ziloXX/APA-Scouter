# Optimización del APA Scouter

Trabajo del 1 de octubre de 2026 sobre `ee0fd11`, en la rama `Nico/optimizacion-scouter`. No se modificó el servicio ni la base de producción.

## Qué encontré y corregí

1. **Posts almacenados sin uso.** Cada lectura de un torneo enviaba de vuelta textos completos al servidor para guardarlos en `thread_posts`. Ningún flujo actual consultaba ese caché. Eliminé esa llamada, ambos endpoints y sus métodos/validación. Se conserva la tabla histórica y la migración anterior para permitir volver a la versión previa; esta entrega detiene su crecimiento, no libera el espacio ya ocupado.
2. **LiveTours descargaba datos que descartaba.** Un rango cubierto devolvía equipos de todos los jugadores. Ahora la base filtra por los jugadores buscados y el navegador consulta lotes de hasta 200 IDs. Se probó un rango de 10.001 IDs y la recuperación ante un fallo en un lote posterior, sin equipos duplicados. Los otros replays siguen guardados porque sirven para scouts de otros usuarios.
3. **Smogon recibía replays repetidos.** La consulta del archivo reenviaba partidas del caché inicial y fuera del período elegido. Ahora recibe exclusiones y fechas antes de consultar. Se conservan las partidas sin fecha, los límites inclusivos anteriores y la deduplicación del cliente como respaldo. Si se superan 10.000 exclusiones se omite ese filtro para respetar el límite de la API.
4. **Transferencias sin comprimir ni revalidar.** El servidor comprime JSON/texto de al menos 1 KB cuando el cliente acepta gzip y el resultado ocupa menos. La compresión y las lecturas de archivos son asíncronas. Los estáticos tienen ETag: el navegador puede recibir 304 sin descargar otra vez el contenido. El HTML mantiene revalidación; JSON conserva `no-store`; los archivos versionados conservan caché largo. Se corrigió además el fallback de un asset inexistente, que antes podía cachear HTML como inmutable.
5. **Logs analizados dos veces.** Se reutiliza el análisis de cada replay al inferir identidades y armar el resultado. También se retiró un wrapper redundante y se activaron los controles de TypeScript contra imports, variables y parámetros sin uso.
6. **Repeticiones cubiertas sin escrituras nuevas.** Cuando Smogon devuelve solo equipos ya guardados, ahora omite la actualización redundante de replays, alts y cobertura. Sigue guardando las partidas públicas nuevas aunque el período estuviera cubierto.

El encabezado volvió exactamente al texto anterior, sin un crédito al creador, a pedido suyo.

## Comparación completa del scout de Smogon

Ejecuté [el benchmark reproducible](../scripts/benchmark-smogon.mjs) contra el commit anterior `ee0fd11` y contra esta rama. Ambas versiones hicieron **el mismo scout completo** de Feaniix en `gen5ou`, del 1 de junio al 31 de julio de 2026, con seis torneos, 62 posts por torneo y 18 replays. Recibieron idénticas respuestas simuladas de Smogon y Showdown. Cada ejecución usó su propio servidor y archivo SQLite local. Medí una primera búsqueda y una segunda con el caché ya lleno, en tres bases nuevas por versión; la tabla muestra la mediana. Se incluyó el guardado del enlace compartido, como hace la interfaz.

| Medida | Versión anterior | Rama optimizada | Diferencia |
| --- | ---: | ---: | ---: |
| Tiempo del scout inicial | 107 ms | 79 ms | 26 % menos |
| Tiempo del scout repetido | 46 ms | 25 ms | 46 % menos |
| Datos enviados al servidor, primer scout | 269.409 B | 30.178 B | 89 % menos |
| Datos recibidos, scout repetido | 34.255 B | 1.603 B | 95 % menos |
| Archivo SQLite tras ambos scouts | 385.024 B | 131.072 B | 66 % menos |
| Posts almacenados | 372 | 0 | 372 menos |
| Texto y enlaces de esos posts | 208.158 B | 0 B | 208.158 B menos |
| Equipos obtenidos / replays guardados | 18 / 18 | 18 / 18 | Sin diferencia |

La comparación comprobó también que **los 18 resultados completos coinciden**: jugador, rival, victoria, equipo y procedencia. El caso viejo hizo seis escrituras a `/thread-posts/add` que sumaron 239.568 B de solicitudes. En la repetición descargó 15.577 B del archivo de replays que ya tenía en el scout; la rama nueva devolvió 14 B en esa consulta.

La prueba fija las respuestas externas para que el tiempo mida el código y la base, sin variaciones de red. **No es una medición de un scout real en producción**, ni de la facturación de Render o Turso. El tiempo real dependerá sobre todo de Smogon, Showdown, cantidad de torneos y latencia de la base remota. El espacio SQLite incluye esquema, índices y páginas reservadas; los bytes de texto son el contenido lógico de la tabla retirada. Para repetirla: `node scripts/benchmark-smogon.mjs`, después de instalar las dependencias del repositorio. Los datos de prueba quedan bajo `.test-build/`.

## Mediciones

Bytes del cuerpo, sin contar encabezados. Build local con Node 24.19; gzip nativo, configuración predeterminada:

| Recurso | Sin gzip / primera descarga | Con gzip / revalidación |
| --- | ---: | ---: |
| JavaScript del build | 349.200 B | 109.941 B (68,5 % menos) |
| CSS del build | 15.951 B | 4.107 B (74,3 % menos) |
| JSON sintético de la prueba de transporte | 82.901 B | 621 B |
| Logo sin cambios | 1.217.204 B | 0 B de cuerpo con 304 |

El JSON de prueba repite texto deliberadamente; su compresión no representa el promedio de scouts reales. Los números comparan formatos de entrega del build actual. Tampoco equivalen a ahorro mensual en Render: falta medir el tráfico real, y una capa de la plataforma podría comprimir ya algunas respuestas. Los filtros y la eliminación de escrituras reducen datos antes del transporte; gzip no evita las consultas necesarias a Smogon o Showdown.

Las mediciones de gzip se pueden repetir leyendo los archivos de `dist/assets` con Node y comparando `buffer.length` con `gzipSync(buffer).length`. El JSON exacto está en `tests/transport.test.ts`; `tests/server.test.ts` verifica 304, HEAD, ETag tras cambiar un archivo y la conservación de `Vary: Accept-Encoding`.

## Validación y decisiones

- Base original: 51 pruebas aprobadas. Entrega: **57/57**, con regresiones nuevas y aserciones adicionales en las pruebas existentes. Los tests nuevos fallaron antes de implementar las correcciones.
- TypeScript de cliente y servidor y ambos builds: aprobados. Sin dependencias nuevas.
- Revisión independiente completa: sin defectos críticos ni importantes. Se reprodujo y corrigió su observación sobre `Vary` en respuestas 304; suite completa aprobada después.
- El encabezado se restituyó al de `master`; se verificó además que el benchmark ejecuta ambas versiones con datos y bases separados.
- No se eliminó evidencia de identidad ni se simplificó la reconstrucción de pairings a costa de perder derrotas o atribuir equipos incorrectos. Las pruebas existentes de enlaces privados, sustituciones, ediciones de pairings, cobertura y scouts compartidos siguen pasando.
- La revisión no cuantificó ahorro mensual ni capacidad máxima con usuarios simultáneos. Tampoco se borraron datos históricos: hacerlo sería una operación distinta, con medición y respaldo previos.

El mayor volumen del diff corresponde a pruebas, al benchmark y a documentación. Menos líneas no garantiza menos trabajo: aquí se retiraron escrituras completas, transferencias descartadas y procesamiento repetido.

## Comprobación local

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run build:server
```

En este entorno se ejecutaron los mismos puntos de entrada con Node/pnpm porque no había un comando npm disponible. Se usó el lockfile del repositorio, sin actualizar dependencias.

La rama queda separada para revisión y eventual fusión. El despliegue sigue pendiente de esa decisión.
