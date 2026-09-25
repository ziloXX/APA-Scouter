# Auditoría de APA-Scouter

Fecha: 22 de septiembre de 2026. Repositorio privado: ziloXX/APA-Scouter.
Base revisada: `30c729e3579b00ad46c1254482dd28ab68ddbf2b` (`master`).
Rama de pruebas: `audit/security-reliability-2026-09-22`.

La aplicación tiene una estructura razonable para su tamaño: separa extracción, parser, almacenamiento y presentación, usa consultas SQL parametrizadas y limita la concurrencia de varias descargas. El problema principal es la confianza en los resultados: ciertos errores se interpretan como ausencia de datos y algunas inferencias pueden contaminar futuros scouts. La seguridad de las escrituras también necesita una segunda etapa.

La revisión abarca el código de frontend, servidor, Worker, manifiestos y configuración versionada. No incluye pruebas contra el sitio del torneo, lectura de la base productiva, uso de contraseñas reales, validación del panel de Render ni auditoría completa del historial de Git. La base local de trabajo se recuperó por la conexión de GitHub; el clon HTTPS no estaba disponible en este entorno. Se preserva el árbol original al crear la rama remota, incluido el logo.

## Hallazgos y prioridad

P1 indica alta prioridad; P2, una corrección necesaria pero planificable; P3, mantenimiento. Las líneas enlazadas corresponden a la base auditada.

| Prioridad | Hallazgo | Impacto | Estado en la rama |
|---|---|---|---|
| P1 | Credenciales aparentes en configuración local versionada | El archivo contiene una asignación literal de SMOGON_ACCOUNTS con formato de cuenta y contraseña. No se verificó su vigencia. | Archivo retirado y excluido; pendiente revisar/rotar las credenciales y decidir tratamiento del historial. |
| P1 | El navegador puede escribir datos y cobertura compartidos | Un cliente puede inventar equipos, alts o rangos; quien tenga acceso a la API puede llamar también a /forget. Sin APA_ACCESS_KEY, la API queda abierta. | Validación y límites añadidos; la autenticidad de los datos y los permisos siguen pendientes. |
| P1 | Errores de Showdown se guardan como ausencia de replays | Un 429/500 o un corte de red puede provocar resultados incompletos y cobertura que impide reintentar. | Corregido para fallos HTTP/red; los casos de parser y registros viejos requieren revisión aparte. |
| P1 | Redirecciones de Smogon conservan cookies fuera del origen esperado | Si Smogon devuelve una redirección externa, el cliente original sigue el destino con las cookies y, con relay, la clave del relay. | Se verifica el origen en cada salto. No se demostró un redirect explotable en el proveedor real. |
| P2 | Pantalla de clave consulta el health check público | Con clave configurada, el servidor rechaza APIs pero el usuario no ve el formulario de acceso. | Endpoint de acceso separado; el ping sigue abierto. |
| P2 | Cuerpos JSON sin límite, métodos sin restricción y validación insuficiente | Consumo de memoria, escrituras parciales por entradas inválidas y errores 500 evitables. | Límites de 64 KiB para Smogon y 8 MiB para DB, métodos, tipos, rangos y estructuras validados antes de escribir. |
| P2 | Un fallo al abrir la DB queda memorizado para siempre | Todos los pedidos siguientes fallan hasta reiniciar el proceso. | Se permite reintentar la inicialización. |
| P2 | Cancelar y comenzar otro Live Tour permite que el anterior reemplace el nuevo | El callback consulta una referencia que ya pertenece a la ejecución siguiente. | Cada ejecución conserva su propia marca de cancelación. |
| P2 | El parser mezcla especies si dos Pokémon tienen el mismo nickname | Asigna movimientos al Pokémon incorrecto y duplica especies. | Reproducido con un log sintético; pendiente. |
| P2 | Dependencias con avisos de seguridad | Cuatro paquetes transitivos de herramientas de desarrollo afectados en el lockfile. No demuestra explotación del servidor publicado. | Actualizados; npm audit terminó con 0 avisos. |
| P2 | TypeScript no comprueba el servidor | El build original solo revisa src; esbuild empaqueta el servidor sin verificar tipos. | Se comprueban frontend, servidor y pruebas. |
| P2 | Cobertura con operaciones leer-modificar-escribir fuera de una misma transacción | Dos scouts simultáneos pueden sobrescribir los rangos guardados por el otro. | Pendiente. |
| P2 | Un rescout no retira alts ni asociaciones antiguas que resultaron equivocadas | Se conservan inferencias viejas mediante INSERT OR IGNORE y upserts, aun si la nueva búsqueda no las confirma. | Pendiente; exige definir cómo reemplazar datos sin perder correcciones manuales. |
| P2 | Compartir durante un refresco conserva el token del primer snapshot | Un nuevo clic puede volver a copiar datos anteriores al refresco. | Pendiente. |
| P3 | Configuración local y archivo incremental de TypeScript versionados | Ruido en commits y riesgo de guardar información local. | Retirados de la rama y excluidos. |

## Evidencia de los hallazgos principales

1. **Credenciales en Git.** [Configuración local, línea 6](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/.claude/settings.local.json#L6). No se copian los valores en este informe. El repositorio es privado, pero cualquier persona o integración con lectura puede acceder a ellos. Borrar el archivo en una rama no los elimina de master ni del historial. No se rotaron cuentas porque eso puede cortar el acceso usado durante el torneo.

2. **Confianza en el cliente.** [Clave opcional](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/main.ts#L18), [guardado](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/dbApi.ts#L82) y [borrado de usuario](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/dbApi.ts#L106). La rama comprueba la forma de los datos, pero un equipo inventado que cumpla el esquema todavía puede enviarse. La solución de fondo es que el servidor descargue y analice las replays, y que solo ese proceso pueda acreditar cobertura. Conviene separar el permiso de consulta del permiso de mantenimiento. No se cambió el modelo de acceso durante esta auditoría.

3. **Cobertura incorrecta.** El [proxy original](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/replayProxy.ts#L17) convertía cualquier estado fallido en null con HTTP 200. [Live Tour](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/src/lib/scout.ts#L160) podía marcar el intervalo entero si había alguna replay antigua válida. Las pruebas reproducen el caso de una replay válida y otra fallida: ahora se guarda lo recuperado sin acreditar cobertura y se informa el fallo. También se vuelve a consultar Showdown si falla la lectura del caché. Los scouts Smogon ya tenían una marca de búsqueda incompleta, pero faltaba activarla para fallos de posts, replays, búsquedas públicas y threads truncados. Se añadieron esas rutas. La cobertura histórica previamente incorrecta no se limpió.

4. **Cookies y relay.** [Seguimiento de redirecciones](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/smogon.ts#L126). La rama rechaza otros orígenes antes de enviar el siguiente pedido y añade tiempos máximos a las peticiones. También corrige la [paginación basada en Response.url](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/smogon.ts#L230): con relay, esa URL corresponde al Worker. Se conserva ahora la URL lógica de Smogon. Las pruebas simulan tanto el salto externo como el relay. La comprobación por salto sigue el criterio de [OWASP sobre SSRF](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

5. **Identidad de Pokémon.** [Búsqueda por nickname](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/src/lib/parser.ts#L84). Con Pikachu y Charizard en el preview, ambos apodados Same, se observó este resultado:
   - Charizard con Thunderbolt y Flamethrower.
   - Otro Charizard sin movimientos.
   
   El resultado esperado es Pikachu con Thunderbolt y Charizard con Flamethrower. Conviene construir fixtures para nicknames repetidos, Illusion, Transform, cambios de forma, Trick y habilidades copiadas antes de modificar el parser. Este caso quedó sin corregir para no introducir heurísticas que alteren silenciosamente otros combates.

6. **Concurrencia del caché.** [Cobertura Smogon](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/db.ts#L178) y [Live Tour](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/server/db.ts#L223). La lectura precede al batch transaccional de borrado e inserción. Dos peticiones pueden leer lo mismo y la última sobrescribir la cobertura de la anterior. Es una conclusión del código; no se ejecutó una prueba de carga sobre Turso.

## Otras mejoras recomendadas

- Mostrar el grado de confianza y origen de cada alt. Una victoria publicada no prueba por sí sola que el ganador sea el autor del post. Permitir confirmar o descartar inferencias y mantener las decisiones manuales separadas de las automáticas.
- Distinguir un equipo exacto de un grupo con las mismas especies. [groupTeams](https://github.com/ziloXX/APA-Scouter/blob/30c729e3579b00ad46c1254482dd28ab68ddbf2b/src/lib/groupTeams.ts#L54) elige el primer objeto/habilidad y une todos los movimientos. Puede producir un Pokepaste con más de cuatro movimientos o con datos de variantes diferentes. Conviene exportar una partida concreta o advertir que es una recopilación.
- Revisar paginación de la búsqueda pública de Showdown: actualmente se hace una sola consulta por alt. No se validó con el proveedor cuántos resultados entrega hoy.
- Añadir una cola global con tamaño máximo y cancelación efectiva. El límite actual solo cubre búsquedas de Smogon, confía en el primer x-forwarded-for y vacía todo el mapa al superar 5000 entradas. La posibilidad de falsificar ese header depende de cómo Render lo construya; no se comprobó la configuración real.
- Serializar el login por cuenta y comprobar autenticación efectiva. La presencia de xf_session no prueba que el usuario se haya autenticado. No se probaron credenciales reales.
- Definir vigencia del caché y retención de scouts compartidos; actualmente pueden crecer sin límite. Si se consideran privados por enlace, aumentar la entropía de los tokens nuevos. No se modificaron tokens existentes.
- Usar una transacción para cada guardado compuesto de replays, alts, asociaciones y cobertura. La validación previa evita entradas malformadas, pero una caída de DB a mitad del guardado aún puede dejar una operación parcial.
- Separar smogonScout.ts, de unas 860 líneas, en extracción de fuentes, inferencia de alts, caché y armado de resultados. Compartir contratos de tipos entre cliente y servidor y reducir any en los límites externos.
- Medir rendimiento con scouts representativos antes de aumentar concurrencia. Hay lecturas duplicadas posibles mientras una replay está en vuelo y múltiples parseos del mismo log. Un caché de promesas y del resultado del parser es una optimización razonable para una segunda rama.
- El logo original pesa unos 1,22 MB. Conviene generar una versión web optimizada y medir el impacto. El JavaScript original pesaba 335,44 kB, 104,94 kB comprimido; la rama queda en torno a 337 kB. Esta entrega prioriza corrección y seguridad, no una reducción del bundle.
- Servir estáticos sin readFileSync en cada petición si la carga lo justifica. Agregar métricas de latencia, fallos por proveedor, cola y aciertos del caché sin registrar cookies, claves ni cuerpos sensibles.
- Agregar navegación por teclado al control desplegable de TeamRow, estados de error visibles y una indicación clara cuando el scout está incompleto.
- Documentar las variables del Worker/relay y la clave comunitaria: render.yaml solo menciona cuentas Smogon y Turso. Para builds reproducibles, usar npm ci cuando se revise el despliegue.
- Master no aparecía protegida en la consulta de GitHub y no hay workflows en el árbol revisado. Recomiendo comprobaciones automáticas y revisión previa a fusionar. No se cambiaron reglas del repositorio ni se añadió CI remoto.

## Código sobrante y buenas prácticas

No encontré una gran cantidad de componentes claramente muertos. El chequeo adicional con noUnusedLocals y noUnusedParameters pasó. Es más útil eliminar configuración local y artefactos generados, centralizar el lector JSON duplicado y mejorar contratos que borrar módulos usados por el scouter. El getter searchLoad no tiene consumidores en el árbol revisado; es una limpieza pequeña que puede hacerse junto con la refactorización de la cola.

Se mantuvieron React y Vite en sus versiones principales actuales del proyecto. Se declararon esbuild y @types/node como dependencias de desarrollo directas, porque se usan explícitamente. No se cambió el esquema SQL ni render.yaml.

## Comprobaciones realizadas

- Compilación original de frontend y servidor: correcta.
- 15 pruebas automatizadas: correctas. Incluyen JSON/métodos/límites, validación previa a escrituras, recuperación de DB, proxy, cobertura tras fallos, caché inaccesible, cancelación, headers de autenticación, parser básico, estadísticas, redirecciones, relay y un servidor real contra SQLite en memoria.
- TypeScript de frontend, servidor y pruebas: correcto.
- Build de Vite y bundle del servidor: correctos.
- npm audit original: cuatro paquetes afectados, uno moderado y tres altos. Tras actualizar dependencias compatibles: cero avisos.
- Paquetes corregidos: baseline-browser-mapping 2.10.42 → 2.11.25; browserslist 4.28.5 → 4.29.0; nanoid 3.3.15 → 3.3.19; postcss 8.5.16 → 8.5.28. Son dependencias de desarrollo en este lockfile; [ejemplo de aviso de PostCSS](https://github.com/advisories/GHSA-r28c-9q8g-f849).
- No se probó el flujo autenticado real de Smogon, el relay desplegado ni la base del torneo. Tampoco se hizo validación visual completa del navegador.
- Cero avisos de npm no significa ausencia de vulnerabilidades. El modelo de confianza y los pendientes anteriores siguen siendo relevantes.

## Cómo evaluar la rama sin tocar el torneo

1. Obtener la rama audit/security-reliability-2026-09-22 en un directorio aparte y usar Node 22.16 o posterior. Las verificaciones de esta auditoría usaron Node 24.19.
2. Ejecutar npm ci, npm run typecheck, npm test, npm run build y npm run build:server.
3. Para una prueba manual, usar .env.example como guía y un archivo SQLite local nuevo. No copiar TURSO_DATABASE_URL ni TURSO_AUTH_TOKEN de producción. Una instancia de prueba conectada a la base del torneo sí podría modificarla aunque use otra rama.
4. Probar clave correcta/incorrecta, Live Tour pequeño, cancelación seguida de otro scout, un scout compartido y una caída simulada del proveedor.
5. Para Smogon real, preparar cuentas de prueba y un relay separado, si hace falta. Comparar los resultados con un conjunto conocido de replays antes de decidir la incorporación.
6. No abrir previews que hereden secretos productivos sin revisar su configuración. Render puede crear entornos al abrir PRs si esa función está habilitada; ver [documentación de previews](https://render.com/docs/preview-environments). Por eso esta entrega queda en una rama, sin PR ni despliegue.

La retirada de .claude/settings.local.json y tsconfig.tsbuildinfo afecta solo la rama nueva. Ambos siguen recuperables en el commit base; el primero conserva allí la exposición de sus valores. No se modificaron master, variables productivas, cuentas, base del torneo ni configuración del servicio.

