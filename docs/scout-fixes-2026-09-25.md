# Correcciones del scouter, 25 de septiembre de 2026

Trabajo local en `audit/security-reliability-2026-09-22`. Sin cambios en producción, push ni deploy.

## Identificación de alts

La reconstrucción conserva los pairings del host, sus rondas y el ganador marcado en negrita. Publicar una victoria no identifica al autor ni al rival por sí solo: la replay debe encajar con el cruce. Se comprueban resultados de series, no solo el ganador de una partida de un BO3.

Los anuncios de extensión se resuelven contra la ronda indicada o la anterior del mismo torneo y edición. Los anuncios de sustitución necesitan dirección explícita y menciones a ambos jugadores. Las predicciones de otros usuarios no reemplazan los pairings del host. Los posts con varios resultados se separan por sus enlaces; los casos ambiguos no generan alts nuevas.

Pruebas de regresión: Feaniix/Cow/Zentrox Boost, Mashing/Eduardo Carapinga y PKMN Master/BlazingDark, además de pools, victorias publicadas por terceros, extensiones y sustituciones de rondas anteriores.

La política `pairing-v3` revalida las asociaciones antiguas. Un re-scout completo descarta las identidades inferidas previas; conserva las alts manuales y las replays originales. Como las identidades se comparten entre tiers, su invalidación también limpia las asociaciones y coberturas derivadas de otras tiers del jugador, que se reconstruyen al volver a buscarlas. Se conservó una copia local de la base antes de esta prueba.

## Replays privadas

El enlace de acceso completo se conserva por separado del identificador de la replay, incluyendo el token privado y `?p2`. Se mantiene en los resultados, la base y los scouts compartidos. Guardar posteriormente un enlace público o más corto no reemplaza el enlace completo.

Se comprobó la replay `gen5ou-2648151201` de Feaniix contra Durk27 con su enlace privado: respuesta HTTP 200, guardado y enlace visible correctos. El token no se reproduce en este informe.

## Leads e Items

Leads muestra una tabla ordenada por uso. Cuenta los Pokémon que salen al inicio de la batalla, no el orden del team preview. El porcentaje usa solo partidas con lead conocido y la vista informa cuántas tienen ese dato. Items muestra tarjetas por Pokémon, con frecuencia de objetos revelados y apariciones sin objeto conocido.

Las dos vistas respetan los filtros. Se verificaron en el navegador con la replay real de Feaniix/Durk27: Latios como lead y Yache Berry, Leftovers, Colbur Berry y Life Orb como objetos revelados. No se inventan objetos ni leads cuando faltan datos.

## Rendimiento

Se paralelizaron las búsquedas de series y alts con límites de concurrencia. Las descargas repetidas comparten su petición en curso; los logs de replays se analizan una vez durante la inferencia. Se evitan otras ediciones del torneo, hilos administrativos irrelevantes y descargas de rondas ajenas al jugador.

Se corrigió un gasto de CPU detectado durante la prueba real: un post con muchas menciones comparaba todos los pares de usuarios para buscar sustituciones, aunque no anunciara ninguna. Ahora se descarta primero el texto sin expresiones de sustitución y, cuando sí las hay, se revisa cada nombre una vez y se valida la mención del nombre capturado. Una comprobación local con 2.000 menciones y una sustitución real tardó 297 ms. También se informa qué torneo se está comprobando durante la fase de replays.

## Verificación y límites

- 46 tests aprobados, sin fallos.
- TypeScript del cliente y servidor sin errores.
- Build de Vite y bundle del servidor correctos.
- Revisión independiente de código; se corrigieron sus hallazgos de inferencia, CPU y enlaces duplicados.
- Revisión visual de las nuevas vistas y comprobación real del enlace privado.

La prueba completa de Feaniix en gen5ou terminó en 288,8 segundos (4 min 49 s): 113 partidas, cuatro identidades normalizadas contando la principal, cero partidas de Zentrox Boost y ninguna advertencia. Conservó el enlace privado indicado y 112 partidas tenían lead conocido; una provenía del archivo anterior sin ese dato. Leyó 180 hilos y solicitó 2.059 recursos de Showdown. Estos números describen esta corrida histórica completa, no un tiempo garantizado para futuros scouts. El resultado quedó guardado en la base local de prueba.

Los pairings publicados solo como imagen no se interpretan. Tampoco se deducen identidades nuevas cuando no hay evidencia suficiente del cruce. Esto puede dejar fuera alts reales; se prioriza no asignar cuentas de otros jugadores. Los scouts compartidos antiguos son instantáneas y no se reescriben: hay que generar uno nuevo después de re-scoutear.

El tiempo total sigue dependiendo de Smogon, Showdown y la cantidad de torneos. No se promete un tiempo fijo ni una reducción porcentual global sin mediciones comparables.
