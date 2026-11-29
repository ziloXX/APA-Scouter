# APA Scouter

[![Demo Interactiva](https://img.shields.io/badge/Demo%20Interactiva-GitHub%20Pages-74acdf?style=for-the-badge)](https://ziloxx.github.io/APA-Scouter/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb?style=for-the-badge&logo=react&logoColor=0b172a)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)

Una página para la comunidad APA que junta los equipos que usó un rival de Smogon, para preparar las partidas de torneo sin pasar horas buscando replays a mano.

👉 **[Probar la Demo Interactiva (sin login de Discord)](https://ziloxx.github.io/APA-Scouter/)** — Funciona en vivo contra la API pública de Pokémon Showdown y está acotada a **3 casos reales guiados** (la búsqueda libre y las replays privadas del foro quedan reservadas para los usuarios aprobados de APA):

1. **Live Tours en vivo (`BKC · gen7ou`, rango `559160–559240`):** barre 81 replays reales directo contra Showdown en tiempo real y arma los equipos al vuelo.
2. **Scout nuevo reciente (`SoulWind · gen9ou`, desde `2026-06-01`):** muestra el flujo real desde cero buscando, descargando y analizando partidas recientes sin caché previo.
3. **Scout cacheado + refresco en segundo plano (`Finchinator · gen9ou`, desde `2025-01-01`):** abre al instante el historial 2025 ya guardado y busca sus partidas reales de 2026 en segundo plano.

## Para qué lo hice

Antes de una partida de torneo en Smogon sirve mucho saber qué suele jugar el rival. Hacerlo a mano es lento: hay que buscar en el foro los torneos donde jugó, abrir cada replay de Pokémon Showdown y anotar qué Pokémon, movimientos e ítems llevaba. Con un rival que jugó mucho se va una tarde entera.

El Scouter hace ese trabajo solo. Le pasás el usuario del rival y la tier, y te devuelve todos los equipos que encontró, ordenados y listos para analizar o compartir con el resto del equipo.

## Cómo funciona

Hay dos formas de buscar:

- **Smogon Scouter:** escribís el usuario de Smogon del rival, sus alts si las conocés y la tier. La página busca en el foro los posts donde aparece, entra a los threads de los torneos y junta los links a replays. Al mismo tiempo busca las partidas públicas de sus cuentas en Showdown. Si en algún torneo jugó con una cuenta que no conocíamos, la descubre cruzando los emparejamientos publicados en el thread con los jugadores de cada replay.
- **Scouter de Live Tours:** sirve para los torneos que se juegan en vivo en el servidor de Smogon (`smogtours`). Esas partidas no aparecen en el buscador de Showdown, así que la página recorre un rango de números de replay y se queda con las de los jugadores que le indicaste.

De cada replay lee el registro de la batalla y arma el equipo del rival con lo que se vio: Pokémon, movimientos, ítems, habilidad, Tera, con qué abrió (`leads`) y si ganó o perdió. El resultado es una lista de equipos que se puede filtrar, agrupar cuando se repiten y resumir en tablas de **Usage**, **Moves**, **Leads** e **Items**. Cada equipo se puede exportar a `pokepast.es`, y todo el scout tiene un link para compartirlo.

Lo que encuentra queda guardado. La próxima vez que alguien busque al mismo rival, el Scouter solo revisa lo nuevo desde la última búsqueda, así que repetir un scout es mucho más rápido que el primero.

Los equipos guardados también llegan a **APACalc**, la extensión de Showdown: durante una partida, si el rival muestra un equipo que ya está en el Scouter, aparece en su banco de equipos junto al Replay Bank. Para vincularla basta con abrir el Scouter con la sesión iniciada y la extensión instalada; la página le pasa una clave de la cuenta que solo sirve para leer ese banco (`GET /api/bank/<tier>`).

Para entrar en producción hace falta una cuenta de Discord. Las cuentas nuevas quedan en espera hasta que un admin las aprueba desde el panel de admin. Ahí también se dan o quitan permisos. Cada scout guardado registra quién lo hizo.

---

## Arquitectura

```mermaid
flowchart LR
    Browser["Navegador (React + TypeScript + Vite)\nParsing de replays y análisis en cliente"]
    Showdown["Pokémon Showdown\n(replays públicas .json)"]
    Server["API Node.js + TypeScript (Render)\nAuth OAuth2 Discord · Cola anti-flood · Proxy"]
    Worker["Cloudflare Worker\n(Relay de IP para Render)"]
    Smogon["Foro de Smogon / Discord OAuth"]
    Turso["Turso (SQLite en la nube)\nCache de scouts, cuentas y bank API"]

    Browser -->|Directo por CORS| Showdown
    Browser -->|/api/* + /showdown-replays| Server
    Server --> Turso
    Server --> Worker
    Worker --> Smogon
```

- **`src/`:** aplicación React + TypeScript armada con Vite (búsqueda en el navegador, parser de logs de Showdown, motor de inferencia de identidad y filtros/tablas de análisis).
- **`server/`:** servidor HTTP en Node.js puro con TypeScript (sin framework), encargado de OAuth2 con Discord, panel de administración, cache persistente en Turso/libSQL, cola multi-cuenta para el anti-flood de Smogon y endpoint del banco de equipos (`bankApi.ts`).
- **`worker/`:** intermediario en Cloudflare Workers (`smogon-relay.js`) para sortear bloqueos de IPs compartidas de Render en Smogon y Discord.
- **`render.yaml` & `.github/workflows/`:** blueprint de despliegue en Render y publicación automática de la demo en GitHub Pages.

---

## Desarrollo y demo local

Requiere Node.js 22+ (recomendado Node 24).

```bash
# Instalar dependencias
npm ci

# Compilación completa
npm run build
npm run build:server

# Compilar y previsualizar el Modo Demo con casos reales
npm run build:demo
npx vite preview --mode demo
```

Para levantar el entorno completo con servidor local y base SQLite en disco, copiá [`.env.example`](.env.example) a `.env` (podés usar `AUTH_DISABLED=true` solo en local).
