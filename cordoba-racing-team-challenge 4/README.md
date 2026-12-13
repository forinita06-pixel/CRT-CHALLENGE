# Córdoba Racing Team Challenge

**«Domina el circuito. Marca el mejor tiempo.»**

Videojuego web multijugador 2D de carreras arcade con cámara cenital diseñado para **Córdoba Racing Team** (Formula Student, Universidad de Córdoba) y orientado a charlas educativas con alumnado de 2.º de Bachillerato.

Funciona directamente desde cualquier navegador web moderno en móviles, tabletas (en orientación horizontal) y ordenadores, sin requerir que los participantes instalen software ni extensiones. Además incluye un **modo local de emergencia para 3 jugadores** en un mismo ordenador sin conexión a Internet.

---

## Requisitos previos

Para ejecutar el servidor local o desplegar el proyecto en un servidor propio:

- **Ruby 2.6 o superior** (preinstalado en macOS; en Linux mediante `ruby` o Docker).
- **SQLite 3** (`sqlite3` CLI disponible en PATH, preinstalado en macOS y habitual en Linux).
- **Navegador web moderno** para los jugadores (Google Chrome, Microsoft Edge, Safari o Mozilla Firefox).
- **Sin dependencias externas**: el proyecto no usa `npm`, *bundlers* ni gemas externas de Ruby (`0` paquetes de terceros).

---

## Instalación y configuración

1. Descarga o descomprime la carpeta del proyecto `cordoba-racing-team-challenge`.
2. (Opcional) Copia el archivo de configuración de ejemplo sin secretos:
   ```bash
   cp .env.example .env
   ```
3. Ajusta `.env` si necesitas cambiar el puerto (`PORT=3000`), la ruta de base de datos o los límites de sala.

---

## Ejecución en desarrollo y uso rápido

### En macOS / Linux (terminal)
```bash
ruby server/app.rb
```
O bien, en macOS, haz doble clic sobre `iniciar-local.command` para arrancar el servidor y abrir el navegador automáticamente en `http://localhost:3000`.

### Acceso desde móviles en la misma red Wi-Fi (modo charla)
1. Arranca el servidor en el portátil (`HOST=0.0.0.0`, puerto `3000` por defecto).
2. Comprueba la IP local del portátil (ej. `192.168.1.45`) y comparte `http://192.168.1.45:3000` (o un dominio HTTPS en la nube, recomendado para evitar restricciones de red escolar).

---

## Ejecución de pruebas

```bash
ruby tests/run_all.rb
```

También pueden ejecutarse individualmente:
- `ruby tests/unit_server_test.rb` (seguridad, filtro de apodos, *rate limiting*, SQLite, desempates y trazado).
- `ruby tests/frontend_engine_test.rb` (física arcade, frenada, vueltas, puntos de control y fantasma).
- `ruby tests/integration_multiplayer_test.rb` (5 salas simultáneas, 15 jugadores, reconexión, anti-trampas, revancha y nueva sala).
- `ruby tests/expansion_multicircuit_test.rb` (4 circuitos, modo campeonato 25/18/15, cambio de circuito y estadísticas).
- `ruby tests/customization_test.rb` (garaje 2D, dorsales 1..999, colores no duplicados/parecidos, concurrencia, bloqueo en campeonato, reconexión e igualdad de físicas).
- `ruby tests/history_capacity_test.rb` (30 salas simultáneas, códigos únicos, persistencia permanente tras reinicio de servidor, filtros por fecha/circuito/apodo/modo, ranking histórico global y convivencia con Top Diario).
- `ruby tests/e2e_browser_test.rb` (servidor HTTP, cabeceras de seguridad y renderizado real en Chrome Headless).

---

## Construcción y ejecución en producción

El frontend no requiere paso de compilación ni transpilación. Para producción:
1. Usa `Dockerfile` o ejecuta `ruby server/app.rb` detrás de un proxy inverso con **HTTPS / WSS** (Nginx, Caddy, Cloudflare, Render, Fly.io o Railway).
2. Asegúrate de fijar `TZ=Europe/Madrid` para el reinicio diario del podio a las `00:00`.
3. Consulta la guía completa en [docs/despliegue.md](docs/despliegue.md).

---

## Modos, circuitos y clasificaciones

- **4 circuitos arcade 2D** con vista previa, dificultad, récord absoluto, Top 3 diario y Top 3 histórico:
  1. **Montmeló (Barcelona-Catalunya)** — Dificultad Media.
  2. **Red Bull Ring (Austria)** — Dificultad Fácil.
  3. **Mónaco** — Dificultad Alta.
  4. **Spa-Francorchamps** — Dificultad Media-Alta.
- **Modo Carrera Única** (elige circuito) y **Modo Campeonato** (los mismos 3 jugadores disputan los 4 circuitos en orden: Montmeló → Red Bull Ring → Mónaco → Spa, sumando **25 / 18 / 15 puntos** tras cada carrera hasta el podio final de campeonato).
- **Continuidad sin salir de la sala**: al terminar cada carrera se puede repetir el mismo circuito, cambiar de circuito, iniciar campeonato o avanzar al siguiente circuito del campeonato manteniendo la sala y los 3 jugadores.
- **Clasificaciones y Estadísticas** desde el menú principal: podio diario global, Top 3 diario e histórico por circuito, clasificación global histórica, historial completo de tiempos filtrable por circuito, carreras totales, participaciones, circuito más jugado, récords por circuito e historial de campeonatos.
- **Personalización visual del monoplaza (Garaje 2D)**:
  - Botón **«Personalizar coche»** disponible antes de crear o unirse a una sala, en la sala de espera, en el podio (antes de revancha o cambio de circuito) y en el modo local para 3 jugadores.
  - Permite personalizar **color libre o paleta predefinida** (impidiendo colores prácticamente idénticos dentro de la misma sala), **dorsal (1–999)** único por sala, **5 diseños/pegatinas** (*Clásico CRT*, *Competición*, *Moderno*, *Carbono* y *Tecnológico*, arquitectura extensible en `public/js/engine/car-sprites.js`), **6 cascos de piloto** y **4 efectos ligeros** (*Sin efecto*, *Resplandor suave*, *Estela ligera* y *Destello al cruzar meta*).
  - **100 % estético y sin persistencia entre sesiones**: no altera velocidad, aceleración, frenada, adherencia ni cronómetros, y se reinicia automáticamente al cerrar la página o abandonar la sala.
  - En **Modo Campeonato**, la personalización elegida al inicio se mantiene fija durante los 4 circuitos y vuelve a desbloquearse al finalizar el campeonato.
  - El dorsal (`#N`) y el color elegido se muestran automáticamente en el morro del coche, el HUD, los podios, el Top diario, los Tops históricos y las estadísticas.
- **Historial permanente de partidas y Clasificación histórica global**:
  - Nueva sección **«Historial de partidas»** accesible desde el menú principal, independiente del Top Diario y sin borrado diario (persistente en SQLite entre reinicios).
  - Almacena todas las vueltas oficiales válidas agrupadas cronológicamente por fecha (`13 de diciembre de 2026`, `14 de diciembre de 2026`...) mostrando fecha, hora, apodo, dorsal, circuito, tiempo, color del coche y tipo de partida (*Carrera única* o *Campeonato*).
  - Incluye buscador de apodo (insensible a mayúsculas y tildes) y filtros por fecha, circuito y tipo de partida.
  - Incorpora **Clasificación histórica global** con vistas de **Top 3 histórico global**, **Top 10 histórico global** y **Ranking completo histórico**.
- **Capacidad ampliada a 30 salas simultáneas**: hasta **30 salas activas** (90 jugadores simultáneos, 3 por sala) con el mismo sistema de códigos de 6 caracteres e inicio automático.

---

## Controles para jugadores

- **Ordenador y móvil/tableta (modo en línea)**:
  - **Ruletita direccional 360° en pantalla** (arrastrando con ratón, trackpad o dedo hacia delante/arriba, derecha, izquierda o atrás/abajo, sin botones separados de acelerar o frenar).
  - También admite teclado en ordenador (`W / A / S / D` o `Flechas de dirección`).
- **Móvil y tableta**: orientación **horizontal obligatoria** para mantener la pista y la ruletita cómodas sin ocultar curvas.
- **Modo local (3 jugadores en un mismo PC)**:
  - Columna izquierda (Verde CRT): `W / S / A / D`.
  - Columna central (Azul): `Flechas`.
  - Columna derecha (Rojo): `I / K / J / L`.
  - Incluye pantalla previa para comprobar pulsaciones simultáneas y reasignar teclas.

---

## Documentación incluida

- [docs/arquitectura.md](docs/arquitectura.md): arquitectura técnica, salas, sincronización, validación de tiempos, SQLite, podio diario, reconexión y modo local.
- [docs/mantenimiento-y-recursos.md](docs/mantenimiento-y-recursos.md): sustitución de logotipo, monoplazas, color corporativo, circuito y audio; copias de seguridad.
- [docs/privacidad-y-seguridad.md](docs/privacidad-y-seguridad.md): privacidad, retención mínima de datos, medidas de seguridad y limitaciones conocidas.
- [docs/despliegue.md](docs/despliegue.md): alternativas de alojamiento, requisitos técnicos y guías paso a paso.
- [docs/pruebas-manuales.md](docs/pruebas-manuales.md): guion reproducible de pruebas manuales multiplataforma.
- [docs/informe-verificacion.md](docs/informe-verificacion.md): resultados de verificación y lista de mejoras futuras.
- [LICENSES.md](LICENSES.md): registro de licencias de todos los recursos y plantilla para nuevos recursos.

---

## Solución de problemas rápida

- **«Las salas en línea no conectan»**: comprueba que accedes mediante `http://` o `https://` (no `file://`) y que el proxy/firewall permite WebSockets (`/ws`).
- **«En móvil aparece aviso de girar pantalla»**: bloquea la rotación automática en horizontal o gira el dispositivo; el juego exige modo apaisado para mostrar controles y pista con claridad.
- **«No suena el audio en Safari o iPhone»**: toca cualquier botón de la pantalla (p. ej. el botón de sonido) para desbloquear el contexto de audio del navegador y revisa que el interruptor lateral de silencio del iPhone no esté activado.
- **«En modo local no entran dos teclas de un jugador a la vez»**: algunos teclados económicos tienen bloqueo (*ghosting*) en ciertas combinaciones. Usa la pantalla previa de prueba y pulsa **«Reasignar»** para cambiar la tecla afectada.
