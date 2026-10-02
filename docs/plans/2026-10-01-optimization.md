# Optimización del Scouter — 1 de octubre de 2026

Base: `ee0fd11e8c173420d13dc96e559c6f6a410a10ec` (master). Rama: `Nico/optimizacion-scouter`.

## Alcance y diagnóstico

Conservar resultados, inferencia de identidad, enlaces privados, cobertura, scouts compartidos y diseño. No modificar producción ni borrar datos históricos.

La base pasa sus 51 pruebas. La revisión de referencias no detectó variables/imports sin uso mediante TypeScript. La cantidad de líneas por sí sola no mide lentitud: priorizamos transferencias, escrituras y trabajo repetido que sí se pueden demostrar.

- Smogon escribe textos completos en `thread_posts`, pero ningún flujo vigente lee ese caché. Los cruces editados requieren evidencia fresca del foro.
- LiveTours pide todos los replays de un rango cubierto y descarta en el navegador los de otros jugadores. Una consulta de más de 10.000 IDs supera además el límite de la API.
- El servidor devuelve JSON/texto sin compresión y archivos sin validadores HTTP. El logo pesa 1.217 MB y puede volver a transferirse completo.
- Smogon analiza nuevamente logs que ya procesó al resolver identidades.
- La consulta de archivo Smogon vuelve a descargar partidas recibidas en el caché inicial y partidas fuera del período solicitado. Agregar exclusiones y fechas a esa consulta preservando partidas sin fecha y compatibilidad con clientes anteriores.

## Implementación

1. Retirar escritura, lectura y validación de los endpoints obsoletos de posts. Conservar la tabla y migraciones existentes para no introducir borrados ni impedir volver a la versión anterior.
2. Filtrar replays por jugadores dentro de la base y consultar el caché LiveTours por lotes. Mantener recuperación ante fallos sin duplicar resultados. Conservar los replays de otros jugadores como caché útil para futuras búsquedas.
3. Comprimir respuestas textuales grandes si el cliente acepta gzip. Incorporar ETag y respuestas 304 para estáticos, mantener JSON privado con `no-store`, HTML revalidable y assets versionados inmutables. Evitar lecturas de disco síncronas por solicitud.
4. Reutilizar el análisis de logs dentro del scout.

## Verificación y entrega

Agregar primero regresiones que fallen para los cambios de comportamiento. Probar selección por ambos jugadores, rangos extensos, fallo de un lote posterior, conservación de resultados, eliminación de escrituras obsoletas y negociación HTTP real (gzip, q=0, HEAD, ETag). Ejecutar suite completa, TypeScript y builds de cliente/servidor; inspeccionar interfaz y revisar el diff de forma independiente. Medir bytes de respuestas con fixtures reproducibles, sin extrapolarlos al ahorro mensual real. Entregar rama y PR para revisión, sin desplegar.

## Registro de cierre

Tareas 1–4 implementadas. Se amplió el filtro del archivo Smogon al confirmar una segunda transferencia del caché inicial. Decisión: conservar tabla histórica y caché compartido útil; borrarlos habría afectado rollback o futuros scouts. Se reprodujo y corrigió también la observación del revisor sobre `Vary` en 304. El encabezado original se restauró a pedido del creador. Se añadió una comparación reproducible del scout de Smogon anterior y optimizado; la medición detectó y permitió retirar una escritura redundante al repetir un scout cubierto. Resultados, límites y decisiones en [el informe de entrega](../optimizacion-2026-10-01.md).
