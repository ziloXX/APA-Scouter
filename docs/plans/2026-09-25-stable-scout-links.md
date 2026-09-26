# Purga y enlaces estables de scouts

## Diseño acordado

- Vaciar los datos derivados y cachés antiguos, incluidos todos los contenidos de scouts compartidos. Conservar únicamente alts manuales y equivalencias entre tokens históricos y una identidad normalizada de Smogon + tier.
- Elegir como token canónico el del enlace compartido más reciente por identidad. Los enlaces anteriores quedan como alias sin datos; tras un scout nuevo resuelven al único contenido actualizado. Antes de ese scout indican que está pendiente.
- Un nuevo scout Smogon completo actualiza automáticamente el contenido del enlace estable; el botón Compartir devuelve el mismo enlace. No publicar resultados parciales o con advertencias. Live Tours conserva su semántica actual de enlaces por búsqueda.
- Ejecutar la purga una sola vez, de forma idempotente, al inicializar la base de producción después del despliegue. No exponer un endpoint público de borrado.

## Verificación

1. Pruebas de migración con dos enlaces históricos del mismo usuario y tier, otra tier, datos antiguos, y una alt manual.
2. Pruebas de publicación repetida, resolución de alias y validación de identidad.
3. Suite, typechecks, compilación cliente/servidor y prueba local de API.
4. Despliegue y comprobación pública de que los datos antiguos ya no se sirven.
