# APA Scouter

Herramienta de scouting de replays para la comunidad APA. Frontend React/Vite,
servidor Node y almacenamiento libSQL (SQLite local o Turso).

Esta rama es una propuesta de auditoría. No fue desplegada ni cambia el esquema
de la base. El informe está en [docs/auditoria-2026-09-22.md](docs/auditoria-2026-09-22.md).

## Verificación local

Usar Node 22.16 o posterior. Las pruebas se verificaron con Node 24.19.

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run build:server
```

Las pruebas usan servicios simulados y SQLite en memoria; no requieren cuentas
Smogon, relay ni acceso a Turso. La salida de dos errores de conexión simulados
es parte de la prueba de recuperación de la DB.

## Prueba manual aislada

Copiar .env.example a .env y revisar sus valores. No usar la URL ni el token
de la base productiva. Después de compilar, ejecutar npm start y abrir
http://localhost:8081. La clave de ejemplo es solo para la prueba local.

El modo npm run dev / npm run preview no aplica la clave comunitaria; usarlo
solo en una máquina de desarrollo confiable. La comprobación de acceso se prueba
con el servidor standalone y con npm test.

Para búsquedas reales de Smogon se necesitan cuentas de prueba en SMOGON_ACCOUNTS
(formato usuario:contraseña, separadas por coma) y, si corresponde, un relay de
prueba. No compartir cuentas ni datos del torneo con una preview.

No fusionar ni desplegar esta rama sin comparar los resultados con replays conocidas
y revisar los pendientes del informe, especialmente credenciales, permisos de
escritura e identidad de Pokémon en el parser.
