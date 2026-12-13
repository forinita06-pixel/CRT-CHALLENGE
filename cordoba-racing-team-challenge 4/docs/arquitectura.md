# Arquitectura técnica

## 1. Visión general
**Córdoba Racing Team Challenge** utiliza una arquitectura cliente-servidor ligera y portable sin dependencias de terceros:

- **Cliente web (`public/`)**: aplicación web estándar en HTML5 Canvas 2D, CSS3 y JavaScript puro modular. Se ejecuta íntegramente en el navegador de móviles, tabletas y ordenadores sin requerir descargas ni instalaciones.
- **Servidor (`server/`)**: servidor HTTP/1.1 + WebSocket (RFC 6455) escrito en Ruby estándar (`socket`, `json`, `digest/sha1`, `securerandom`, `open3`). Actúa como componente confiable para gestionar salas, cronómetros oficiales, validación de vueltas, reconexiones y podio diario.
- **Almacenamiento (`server/storage.rb`)**: capa desacoplada mediante `BaseStorage`, con implementación por defecto en SQLite 3 (`SqliteStorage`) y alternativa en memoria (`MemoryStorage`).

---

## 2. Estructura de carpetas

```text
cordoba-racing-team-challenge/
├── .env.example              # Plantilla de configuración sin secretos
├── Dockerfile                # Imagen portable basada en ruby:3.3-slim + sqlite3
├── iniciar-local.command     # Lanzador rápido en macOS
├── LICENSES.md               # Registro de licencias de recursos
├── README.md                 # Guía principal
├── data/                     # Base de datos SQLite local (crt_challenge.db)
├── docs/                     # Documentación técnica, despliegue y pruebas
├── public/                   # Aplicación web estática servida al navegador
│   ├── index.html            # Vistas (inicio, salas, carrera, podios, modo local)
│   ├── manifest.webmanifest  # Metadatos PWA en horizontal
│   ├── sw.js                 # Service Worker para soporte offline del modo local
│   ├── assets/
│   │   ├── images/logo-crt.png
│   │   └── sprites/car-{green,blue,red}.svg
│   ├── css/styles.css
│   └── js/
│       ├── main.js           # Coordinador principal, ciclo de vida y calidad adaptativa
│       ├── audio/sound-engine.js
│       ├── engine/
│       │   ├── car-sprites.js
│       │   ├── ghost.js
│       │   ├── physics.js
│       │   ├── race-session.js
│       │   ├── renderer.js
│       │   └── track.js
│       ├── net/ws-client.js
│       └── ui/
│           ├── controls.js
│           ├── hud.js
│           ├── local-mode.js
│           └── validation.js
├── server/
│   ├── app.rb                # Ensamblador HTTP/WS, rutas y ticker de salas (cada 0.2 s)
│   ├── config.rb             # Carga de variables de entorno y .env
│   ├── http_ws_server.rb     # Servidor HTTP estático + WebSocket RFC 6455
│   ├── profanity_es.rb       # Filtro de términos ofensivos en español
│   ├── room.rb               # Máquina de estados de cada sala de 3 jugadores
│   ├── room_manager.rb       # Registro de hasta 5 salas (15 jugadores) y rate limiting
│   ├── security.rb           # Saneamiento de apodos/códigos y RateLimiter
│   ├── storage.rb            # Adaptadores BaseStorage, SqliteStorage y MemoryStorage
│   └── track_validator.rb    # Validación geométrica de circuito, puertas y tiempos mínimos
└── tests/
    ├── unit_server_test.rb
    ├── frontend_engine_test.rb
    ├── integration_multiplayer_test.rb
    ├── e2e_browser_test.rb
    └── run_all.rb
```

---

## 3. Funcionamiento de salas y sincronización multijugador

1. **Creación y acceso (`RoomManager`)**:
   - Máximo `MAX_ROOMS=5` salas simultáneas y `PLAYERS_PER_ROOM=3` jugadores por sala (hasta 15 jugadores activos).
   - Código de sala de 6 caracteres generado con `SecureRandom` sobre el alfabeto `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (sin `0`, `O`, `1`, `I`, `L`).
   - El orden de entrada asigna automáticamente el color: 1.º `green` (`#109339`), 2.º `blue`, 3.º `red`.
2. **Inicio automático (`Room`)**:
   - Al entrar el 3.º jugador, `state` cambia de `waiting_players` a `starting_wait` con cuenta de `10` segundos (`ROOM_START_WAIT_SECONDS=10`).
   - Tras la espera, el hilo *ticker* emite `countdown` (`3`, `2`, `1`) y finalmente `race_go` (`¡YA!`).
   - Cada sala es independiente (tiene su propio `match_id`, temporizadores y resultados).
3. **Visibilidad y fantasma**:
   - El cliente solo renderiza su propio monoplaza y, durante la vuelta `2/2`, su fantasma personal (`GhostPlayer`) si la vuelta `1/2` fue válida.
   - No se muestran los coches rivales en pista; únicamente se sincroniza la clasificación en directo (`room_state`) para el HUD y los podios.
4. **Finalización y desempates**:
   - Al terminar el primer jugador su vuelta `2/2`, el servidor abre el temporizador de `60` segundos (`FINISH_GRACE_SECONDS=60`).
   - Cuando terminan los 3 o vence el plazo, la sala pasa a `podium` y emite `podium_final`.
   - **Reglas de desempate** (en servidor `Room#sorted_standings_locked` y en modo local `LocalModeController#computeSortedStandings`):
     1. Tener al menos una vuelta oficial válida frente a «Sin tiempo».
     2. Menor `bestLapMs`.
     3. Si hay empate en la mejor vuelta, tener 2 vueltas válidas vence a tener solo 1, y gana la mejor segunda vuelta válida (`otherValidLapMs`).
     4. Si persiste el empate, gana quien registró antes el tiempo empatado (orden cronológico de registro en servidor `best_lap_recorded_mono`).

---

## 4. Validación de tiempos en servidor

La física se ejecuta localmente en el navegador a `60 Hz` (`FIXED_DT = 1/60`) para ofrecer respuesta inmediata tanto en teclado como en táctil, pero **el navegador no decide los tiempos oficiales**:

- El servidor guarda en memoria (`Room`) la marca monotónica `Process.clock_gettime(Process::CLOCK_MONOTONIC)` al iniciar cada vuelta (`lap_start_mono`) y al cruzar cada punto de control (`last_cp_mono`).
- Al recibir eventos `cp` o `finish_lap`, `TrackValidator` verifica:
  1. Que la posición `(x, y)` enviada esté dentro del radio válido de la puerta correspondiente (`GATE_TOLERANCE = 210`).
  2. Que los 10 puntos de control (`0..9`) se hayan cruzado en orden estrictamente secuencial.
  3. Que el tiempo entre sectores supere el mínimo físicamente posible (`MIN_SECTOR_MS = 750 ms`).
  4. Que el tiempo total calculado por el servidor (`now - lap_start_mono`) sea físicamente plausible (`>= 13_500 ms` en vuelta oficial).
- Cualquier campo `lapMs` enviado por el cliente es ignorado por `Room#handle_finish_lap`.

---

## 5. Base de datos, clasificaciones históricas, estadísticas y podio diario

- **Tabla `daily_podium` en SQLite (`data/crt_challenge.db`)**:
  - Conserva el podio diario global y por circuito (`id`, `day_key`, `circuit_id`, `nickname`, `car_color`, `lap_ms`, `second_lap_ms`, `recorded_at_ms`, `room_code`, `recorded_at_iso`). Se reinicia automáticamente a las `00:00` (`Europe/Madrid`).
- **Tablas históricas y de estadísticas (persistentes sin borrado diario)**:
  - `lap_history`: almacena todas las vueltas oficiales válidas para Top 3 histórico por circuito, récord absoluto, clasificación global histórica e historial completo de tiempos.
  - `race_stats`: contabiliza carreras disputadas, jugadores participantes y circuito más jugado.
  - `championship_history`: registra cada campeonato completado (ganador absoluto, puntos acumulados `25/18/15` y clasificación de las 4 rondas).
- **Endpoints HTTP adicionales** (manteniendo `/health` y `/api/daily-podium` intactos):
  - `GET /api/circuits`, `GET /api/leaderboards` y `GET /api/stats`.

---

## 6. Reconexión y tolerancia a fallos

- Al unirse a una sala, el cliente guarda `{ roomCode, playerToken, matchId, slotIndex, color }` en `sessionStorage`.
- Si se pierde la conexión WebSocket, la carrera **no se detiene** para los demás; la plaza permanece reservada (`ABANDONED_ROOM_TTL_SECONDS=90`).
- Al reconectar, `WsClient` envía `{ type: 'reconnect', roomCode, playerToken }`. El servidor sustituye el socket anterior si seguía abierto (evitando duplicados), restaura la posición del coche en el último punto de control válido, recupera tiempos/vuelta y reanuda la partida.
- Si el *ping* WebSocket supera `450 ms` o faltan respuestas durante más de `3.2 s`, el HUD muestra **«Conexión inestable»** sin expulsar al jugador.

---

## 7. Modo local de emergencia sin conexión

- Se ejecuta íntegramente en el navegador (`public/js/ui/local-mode.js`) con 3 instancias independientes de `CarPhysics`, `Camera2D` y `RaceSession`.
- El Service Worker (`public/sw.js`) almacena en caché los recursos estáticos tras la primera carga para seguir funcionando sin Internet (también funciona arrancando `ruby server/app.rb` en el portátil del equipo).
- Pantalla dividida en 3 columnas verticales (`Verde: WASD`, `Azul: Flechas`, `Rojo: IJKL`), con comprobación previa de pulsaciones simultáneas (anti-*ghosting*), reasignación libre de teclas y advertencia si la resolución es menor de `980 × 500 px`.
- No abre salas en línea ni escribe en el podio diario.
