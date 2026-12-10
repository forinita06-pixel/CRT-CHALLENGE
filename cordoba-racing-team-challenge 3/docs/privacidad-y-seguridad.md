# Privacidad y seguridad técnica

## 1. Privacidad y minimización de datos

### Qué datos se guardan
- **Durante la partida (en memoria RAM del servidor)**: código de sala, apodo temporal, color asignado (`green`, `blue`, `red`), token aleatorio de sesión para reconexión y tiempos de vuelta de la partida en curso.
- **Podio diario (en `data/crt_challenge.db`, tabla `daily_podium`)**: únicamente `day_key` (`YYYY-MM-DD`), `nickname` (apodo temporal), `car_color`, `lap_ms` (mejor vuelta válida), `second_lap_ms` (solo para desempate interno) y `recorded_at_ms`.
- **No se recopilan ni almacenan**: nombre real, apellidos, correo electrónico, teléfono, cuentas de usuario, contraseñas ni historial de direcciones IP en base de datos.

### Dónde y durante cuánto tiempo
- Los datos de sala viven **exclusivamente en memoria** y se eliminan automáticamente al abandonar la sala (tras `90 s` sin conexiones activas) o por inactividad (`600 s`).
- Los registros del podio diario permanecen en SQLite **únicamente durante el día natural actual en `Europe/Madrid`**. Al cambiar de día (`00:00 Europe/Madrid`), cualquier consulta o inserción elimina automáticamente las filas de días anteriores.
- En el navegador, `sessionStorage` guarda solo el token temporal de reconexión de la pestaña actual y `localStorage` guarda únicamente la preferencia de sonido (`crt_muted`).

---

## 2. Medidas de seguridad aplicadas

1. **Validación y saneamiento de entradas (`server/security.rb`, `public/js/ui/validation.js`)**:
   - Apodos limitados a `2–16` caracteres, limpieza de espacios múltiples, lista blanca de caracteres alfanuméricos/acentos/guiones/puntos, bloqueo de etiquetas HTML/scripts y escape HTML en cualquier renderizado.
   - Filtro automático de términos ofensivos o inapropiados en español (`server/profanity_es.rb`), con normalización de acentos, repeticiones de letras y *leetspeak* básico (`0/1/3/4/5/@/$`).
2. **Códigos de sala y protección frente a fuerza bruta**:
   - Códigos de 6 caracteres generados con `SecureRandom` sobre 30 caracteres sin ambigüedad (`729 millones` de combinaciones posibles para un máximo de 5 salas activas).
   - Limitación de frecuencia en ventana deslizante (`RateLimiter`) por IP para creación de salas, intentos de unión e intentos de apodo, además de un límite por socket para no penalizar a varias personas tras la misma red Wi-Fi escolar.
3. **Autoridad de cronómetros en servidor (`Room` + `TrackValidator`)**:
   - El servidor ignora tiempos calculados en el navegador; cronometra las vueltas en el servidor, valida secuencia de los 10 puntos de control, posición dentro del radio de puerta y tiempos mínimos físicamente posibles (`>= 13.5 s`).
4. **Cabeceras HTTP y protección de archivos (`HttpWsServer`)**:
   - Cabeceras `Content-Security-Policy` (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` y `Referrer-Policy: no-referrer`.
   - Protección frente a *path traversal* al servir estáticos y límite de tamaño en cabeceras HTTP (`16 KB`) y tramas WebSocket (`64 KB`).
5. **Sin secretos en código ni dependencias externas**:
   - Variables configurables mediante `.env` (`.env.example` sin secretos reales).
   - Cero dependencias externas de `npm` o RubyGems.

---

## 3. Limitaciones que permanecen

Este proyecto aplica medidas razonables para un entorno educativo, pero ningún sistema puede considerarse completamente seguro. Limitaciones conocidas a tener en cuenta en producción:

- **Cifrado en tránsito (TLS)**: el servidor Ruby incluido escucha en HTTP/WS plano; en despliegue público en Internet debe colocarse siempre detrás de un proxy inverso o plataforma que termine **HTTPS / WSS** (p. ej. Nginx, Caddy, Fly.io, Render o Cloudflare).
- **Física ejecutada en cliente**: por requisitos de fluidez y baja latencia en móviles modestos, la simulación física ocurre en el navegador y el servidor valida secuencias de checkpoints, coordenadas de puerta y umbrales físicos mínimos. Un usuario avanzado que manipule el cliente podría conducir con parámetros modificados mientras respete los tiempos mínimos de sector/vuelta establecidos.
- **Límite de frecuencia en memoria**: `RateLimiter` es local al proceso del servidor; si en el futuro se escalara a múltiples réplicas haría falta almacenamiento compartido (p. ej. Redis) y configurar la lectura de cabeceras de proxy confiable si procede.
- **Filtro lingüístico**: ninguna lista de palabras ofensivas cubre el 100 % de variantes creativas o jergas nuevas; se recomienda supervisión básica en charlas presenciales.
