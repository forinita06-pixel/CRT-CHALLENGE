# Alternativas de alojamiento y despliegue

El proyecto está diseñado para evitar el bloqueo con un único proveedor: no usa bases de datos propietarias ni SDKs ligados a una nube concreta.

---

## 1. Estimación de requisitos técnicos (15 jugadores / 5 salas simultáneas)

- **CPU**: 1 vCPU compartida es más que suficiente (carga muy baja: solo mensajes JSON ligeros por checkpoint/estado y ticker cada `200 ms`).
- **Memoria RAM**: ~`40–90 MB` en ejecución (recomendado instancia de `256 MB` o `512 MB` para margen del sistema).
- **Almacenamiento**: < `50 MB` para el proyecto completo y < `1 MB` para `crt_challenge.db`.
- **Tráfico de red**: muy bajo (< `2–5 Mbps` pico en descargas iniciales de ~`180 KB` por jugador; tráfico WebSocket por partida < `20 KB` por jugador).
- **Requisitos de entorno**: Ruby (`2.6+` o `3.x`), binario `sqlite3`, zona horaria `tzdata` con `Europe/Madrid` y soporte **WebSockets** + **HTTPS/WSS**.

---

## 2. Alternativa A: Red local en el aula (sin despliegue en nube)

Ideal si el centro educativo tiene Wi-Fi local y los alumnos están en la misma red:
1. En el portátil del equipo, ejecuta `ruby server/app.rb`.
2. Consulta la IP local del portátil y abre `http://<IP_LOCAL>:3000` desde los móviles/tabletas.
3. Si no hay Wi-Fi, usa el botón **«Modo local sin conexión»** desde el propio portátil proyectado en pantalla panorámica.

---

## 3. Alternativa B: Contenedor Docker en cualquier plataforma (Fly.io, Render, Railway o VPS)

El repositorio incluye un `Dockerfile` listo para desplegar sin cambios de código:

### Despliegue en VPS Linux (Ubuntu / Debian) con Docker + Caddy (HTTPS automático)
1. Copia el proyecto al servidor y crea `.env` a partir de `.env.example`.
2. Construye y arranca el contenedor montando un volumen persistente para `data/`:
   ```bash
   docker build -t crt-challenge .
   docker run -d --name crt-challenge --restart unless-stopped \
     -p 127.0.0.1:3000:3000 \
     -v "$(pwd)/data:/app/data" \
     --env-file .env \
     crt-challenge
   ```
3. Configura Caddy como proxy inverso con HTTPS y WebSockets automáticos (`/etc/caddy/Caddyfile`):
   ```text
   challenge.tudominio.es {
     reverse_proxy 127.0.0.1:3000
   }
   ```
4. Recarga Caddy (`sudo systemctl reload caddy`). El juego quedará accesible vía `https://challenge.tudominio.es` con `wss://` automático.

### Despliegue en plataformas PaaS (Render / Railway / Fly.io)
1. Conecta el repositorio o carpeta al servicio indicando despliegue por **`Dockerfile`**.
2. Configura las variables de entorno:
   - `PORT=3000` (o el puerto asignado por la plataforma; `server/config.rb` lee `ENV['PORT']`).
   - `TZ=Europe/Madrid`
   - `STORAGE_BACKEND=sqlite`
   - `DB_PATH=/app/data/crt_challenge.db`
3. Monta un volumen persistente en `/app/data` si deseas conservar el podio diario ante reinicios del contenedor.

---

## 4. Cómo cambiar posteriormente de proveedor o base de datos

- **Cambio de proveedor de alojamiento**: al usar HTTP/WS estándar y `Dockerfile`, basta desplegar la misma imagen/carpeta en el nuevo servidor y copiar `data/crt_challenge.db` si se desea conservar el podio del día.
- **Cambio de base de datos (SQLite -> PostgreSQL/Redis)**: basta implementar una nueva clase que herede de `CRT::BaseStorage` en [server/storage.rb](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/server/storage.rb) respetando los 3 métodos (`get_daily_podium`, `record_daily_entry`, `prune_old_days`) y seleccionarla en `CRT.create_storage(config)`.
