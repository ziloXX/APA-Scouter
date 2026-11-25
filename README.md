# APA Scouter

Una página para la comunidad APA que junta los equipos que usó un rival de Smogon, para preparar las partidas de torneo sin pasar horas buscando replays a mano.

## Para qué lo hice

Antes de una partida de torneo en Smogon sirve mucho saber qué suele jugar el rival. Hacerlo a mano es lento: hay que buscar en el foro los torneos donde jugó, abrir cada replay de Pokémon Showdown y anotar qué Pokémon, movimientos e ítems llevaba. Con un rival que jugó mucho se va una tarde entera.

El Scouter hace ese trabajo solo. Le pasás el usuario del rival y la tier, y te devuelve todos los equipos que encontró, ordenados y listos para analizar o compartir con el resto del equipo.

## Cómo funciona

Hay dos formas de buscar.

En el Smogon Scouter escribís el usuario de Smogon del rival, sus alts si las conocés y la tier. La página busca en el foro los posts donde aparece, entra a los threads de los torneos y junta los links a replays. Al mismo tiempo busca las partidas públicas de sus cuentas en Showdown. Si en algún torneo jugó con una cuenta que no conocíamos, la descubre cruzando los emparejamientos publicados en el thread con los jugadores de cada replay.

El Scouter de Live Tours sirve para los torneos que se juegan en vivo en el servidor de Smogon. Esas partidas no aparecen en el buscador de Showdown, así que la página recorre un rango de números de replay y se queda con las de los jugadores que le indicaste.

De cada replay lee el registro de la batalla y arma el equipo del rival con lo que se vio: Pokémon, movimientos, ítems, con qué abrió y si ganó o perdió. El resultado es una lista de equipos que se puede filtrar, agrupar cuando se repiten y resumir en tablas de uso. Cada equipo se puede exportar a pokepast.es, y todo el scout tiene un link para compartirlo.

Lo que encuentra queda guardado. La próxima vez que alguien busque al mismo rival, el Scouter solo revisa lo nuevo desde la última búsqueda, así que repetir un scout es mucho más rápido que el primero.

Los equipos guardados también llegan a APACalc, la extensión de Showdown: durante una partida, si el rival muestra un equipo que ya está en el Scouter, aparece en su banco de equipos junto al Replay Bank. Para vincularla basta con abrir el Scouter con la sesión iniciada y la extensión instalada; la página le pasa una clave de la cuenta que solo sirve para leer ese banco (`GET /api/bank/<tier>`). Un scout nuevo se ve en la partida siguiente.

Para entrar hace falta una cuenta de Discord. Las cuentas nuevas quedan en espera hasta que un admin las aprueba desde el panel de admin. Ahí también se dan o quitan permisos. Cada scout guardado registra quién lo hizo.

## Cómo está hecho

La página está hecha con React y TypeScript, armada con Vite. La mayor parte del trabajo pasa en el navegador de quien busca: pide las replays directo a Pokémon Showdown y arma los equipos ahí mismo.

El servidor es Node con TypeScript, sin framework. Se encarga del login con Discord, de guardar los resultados y de hablar con el foro de Smogon. El foro solo deja buscar con una cuenta iniciada y hace esperar unos 11 segundos entre búsquedas, así que el servidor usa varias cuentas de Smogon y reparte las búsquedas entre ellas.

Los datos se guardan en SQLite usando Turso como base en la nube. La página corre en el plan gratuito de Render. Smogon y Discord bloquean las IPs de Render, por eso el servidor les habla a través de un Cloudflare Worker que hace de intermediario.

Dónde está cada cosa:

- `src/`: la página (pantallas, búsqueda en el navegador y lectura de replays)
- `server/`: el servidor (login, foro de Smogon, base de datos)
- `worker/`: el intermediario de Cloudflare
- `render.yaml`: la configuración para publicarlo en Render
