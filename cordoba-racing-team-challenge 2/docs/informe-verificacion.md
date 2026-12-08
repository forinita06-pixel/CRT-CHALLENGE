# Informe de verificación, limitaciones conocidas y futuras mejoras

## 1. Resumen de pruebas automatizadas ejecutadas

Todas las pruebas automatizadas disponibles en `tests/` se ejecutaron tras los últimos cambios del proyecto:

### A. Pruebas unitarias de servidor, seguridad y almacenamiento (`ruby tests/unit_server_test.rb`)
- **Estado**: superadas (código de salida `0`).
- **Cobertura verificada**:
  - Validación de apodos (vacíos, `< 2` caracteres, `> 16`, saneamiento de espacios, bloqueo de `<script>` / `javascript:`, filtro español con acentos, *leetspeak* y separación por espacios, aceptación de nombres válidos en español).
  - Escape HTML estricto (`&`, `<`, `>`, `"`, `'`).
  - Generación de códigos de sala de 6 caracteres sin caracteres confusos (`0`, `O`, `1`, `I`, `L`).
  - Limitación de frecuencia (`RateLimiter`) por clave.
  - Geometría de `TrackValidator` (`8629.051` unidades de longitud, 10 puntos de control, validación de distancia a meta y rechazo de vueltas físicamente imposibles como `3000 ms`).
  - Persistencia y desempates del podio diario en `MemoryStorage` y `SqliteStorage` (2 vueltas válidas > 1 vuelta válida, comparación por segunda vuelta válida y reinicio automático al cambiar de fecha `YYYY-MM-DD`).

### B. Pruebas del motor de juego en JavaScript (`ruby tests/frontend_engine_test.rb`)
- **Estado**: superadas (código de salida `0`, ejecutado mediante `osascript -l JavaScript`).
- **Cobertura verificada**:
  - Validación de formularios en cliente.
  - Idénticas prestaciones de velocidad/aceleración entre coche verde, azul y rojo.
  - Frenada perceptible y velocidad limitada en marcha atrás.
  - Simulación completa a `60 Hz`: salida desde parrilla -> vuelta de práctica -> vuelta `1/2` válida (`18383 ms` en conducción automática) -> activación y lectura del fantasma personal en vuelta `2/2` (`18367 ms`) -> finalización correcta.
  - Verificación adicional durante el desarrollo: omisión de un punto de control en vuelta `1/2` invalida la vuelta y desactiva el fantasma en vuelta `2/2`.

### C. Pruebas de integración multijugador (`ruby tests/integration_multiplayer_test.rb`)
- **Estado**: superadas (código de salida `0`) usando sockets TCP/WebSocket reales contra `CRT::Application` (con esperas abreviadas `ROOM_START_WAIT_SECONDS=1`, `FINISH_GRACE_SECONDS=2` y cupos ampliados para probar 15 conexiones desde `127.0.0.1`).
- **Cobertura verificada**:
  - Creación de 5 salas simultáneas con 15 jugadores concurrentes y asignación automática de colores `green`, `blue`, `red`.
  - Rechazo de 4.º jugador en sala completa, rechazo de 6.ª sala y error ante código inexistente.
  - Arranque automático de las 5 salas independientes hasta `race_go`.
  - Reconexión de un jugador desconectado mediante `playerToken` sin duplicar plazas ni pausar la partida.
  - Rechazo en servidor de intentos de finalizar vuelta sin respetar los sectores/tiempos mínimos y bloqueo de `lapMs` manipulado por cliente.
  - Flujo de **Revancha** (conserva los 3 jugadores) y **Nueva sala** (genera código nuevo y cierra la partida anterior).

### D. Pruebas de ampliación multicircuito, campeonato y estadísticas (`ruby tests/expansion_multicircuit_test.rb`)
- **Estado**: superadas (código de salida `0`).
- **Cobertura verificada**:
  - Conducción completa y validación de vueltas en los 4 circuitos (`montmelo`, `redbullring`, `monaco`, `spa`) más generación de sus vistas previas SVG.
  - Campeonato completo de 4 carreras en el orden `Montmeló → Red Bull Ring → Mónaco → Spa` sobre WebSockets reales con suma acumulada `25 / 18 / 15` puntos, ganador absoluto y persistencia en `championship_history`.
  - Cambio de circuito sin abandonar la sala con los mismos 3 jugadores.
  - Endpoints `GET /api/circuits`, `GET /api/leaderboards` (con filtro por circuito) y `GET /api/stats`.

### E. Pruebas E2E HTTP y Chrome Headless (`ruby tests/e2e_browser_test.rb`)
- **Estado**: superadas (código de salida `0`).
- **Cobertura verificada**:
  - Respuesta `200 OK` y cabeceras de seguridad (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`) en los 23 recursos web y endpoints (`/health`, `/api/daily-podium`).
  - Bloqueo de intento de *path traversal* (`/../server/app.rb`).
  - Renderizado real en **Google Chrome Headless (`159.0.8154.33`)**, verificando presencia en el DOM de logotipo, título, subtítulo y botones principales.

---

## 2. Alcance y limitaciones conocidas

- **Pruebas manuales pendientes en dispositivos físicos reales**: las pruebas automatizadas verifican la lógica del motor, las conexiones WebSocket reales, los 15 jugadores simulados y el renderizado en Chrome Headless de macOS; la comprobación táctil multitáctil física en teléfonos Android/iPhone, iPad, Safari iOS y teclados concretos con *ghosting* debe completarse siguiendo [docs/pruebas-manuales.md](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/docs/pruebas-manuales.md).
- **Sprites vectoriales frente a fotografía cenital ortogonal**: los monoplazas utilizan sprites vectoriales SVG limpios derivados fielmente de las 5 fotografías proporcionadas para evitar marcas de patrocinadores externos; si se desea utilizar una fotografía cenital real editada sin patrocinadores, puede sustituirse siguiendo [docs/mantenimiento-y-recursos.md](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/docs/mantenimiento-y-recursos.md).
- **Audio original procedimental**: no se incluyeron archivos de audio externos sin licencia verificada; todos los efectos y música de menú están sintetizados en tiempo real con Web Audio API.
- **Terminación TLS**: el servidor Ruby opera en HTTP/WS local; para uso público en Internet requiere proxy inverso HTTPS/WSS.

---

## 3. Lista de futuras mejoras

1. **Telemetría educativa opcional post-carrera**: mostrar a los alumnos un resumen visual de su trazada o velocidad máxima alcanzada en recta al finalizar la partida.
2. **Panel de proyección para aula**: vista opcional de solo lectura para proyector con el podio diario en tiempo real y el código de sala en grande durante las charlas.
3. **Configuración de varios trazados**: permitir alternar entre el circuito inspirado en Montmeló y un trazado estilo *autocross* oficial de Formula Student.
4. **Adaptador adicional para Redis / PostgreSQL**: en caso de escalar el evento a múltiples aulas simultáneas con cientos de jugadores concurrentes.
5. **Efectos de sonido muestreados de un motor real CRT**: grabar sonido real del monoplaza de Córdoba Racing Team en banco o pista y añadirlo con atribución propia del equipo.
