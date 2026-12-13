# Mantenimiento y sustitución de recursos

## 1. Sustitución del logotipo de Córdoba Racing Team
1. Prepara el nuevo logotipo en formato **PNG con fondo transparente** y buena resolución (recomendado ancho `1200–2000 px`, ligero `< 150 KB`).
2. Reemplaza el archivo [logo-crt.png](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/assets/images/logo-crt.png).
3. Si cambias la versión de caché offline, incrementa `CACHE_NAME` en [sw.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/sw.js) (por ejemplo de `crt-challenge-v1` a `crt-challenge-v2`).
4. Actualiza la fila correspondiente en [LICENSES.md](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/LICENSES.md).

---

## 2. Sustitución de fotografías y sprites del monoplaza
Actualmente los tres monoplazas se dibujan a partir de sprites vectoriales SVG limpios basados en las 5 vistas del CRT #228 (sin marcas externas):
- [car-green.svg](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/assets/sprites/car-green.svg)
- [car-blue.svg](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/assets/sprites/car-blue.svg)
- [car-red.svg](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/assets/sprites/car-red.svg)

Para sustituirlos por sprites cenitales PNG propios (por ejemplo, generados a partir de una nueva foto cenital recortada sin patrocinadores externos):
1. Coloca los archivos con vista cenital apuntando hacia la **derecha (`+X`)**, con relación de aspecto aproximada `5:3` (p. ej. `240 × 144 px`), fondo transparente y sin marcas externas no autorizadas.
2. Guárdalos en `public/assets/sprites/` (por ejemplo `car-green.png`, `car-blue.png`, `car-red.png`).
3. Actualiza las rutas `spriteUrl` dentro de `CAR_COLORS` en [car-sprites.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/js/engine/car-sprites.js) y añádelos a `STATIC_ASSETS` en [sw.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/sw.js).
4. Documenta el recurso en [LICENSES.md](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/LICENSES.md).

---

## 3. Modificación del verde corporativo (`#109339`)
El verde corporativo oficial `#109339` (según `Color institucional.docx`) aparece en los siguientes puntos:
- [styles.css](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/css/styles.css): variable CSS `--crt-green: #109339;`.
- [car-green.svg](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/assets/sprites/car-green.svg): rellenos y bordes `#109339`.
- [car-sprites.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/js/engine/car-sprites.js) y [hud.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/js/ui/hud.js): `CAR_COLORS.green.primary` y `COLOR_HEX.green`.
- [renderer.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/js/engine/renderer.js): barreras alternas y cartelería CRT.
- [index.html](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/index.html) y [manifest.webmanifest](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/manifest.webmanifest): `theme-color`.

---

## 4. Sustitución o ajuste del circuito
La geometría del circuito debe mantenerse **idéntica** entre cliente y servidor para que los puntos de control coincidan:
1. Edita la lista `RAW_CONTROL_POINTS` en [track.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/js/engine/track.js).
2. Copia exactamente los mismos puntos en `RAW_CONTROL_POINTS` de [track_validator.rb](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/server/track_validator.rb).
3. Ajusta `MIN_OFFICIAL_LAP_MS` y `MIN_PRACTICE_LAP_MS` en `track_validator.rb` si la longitud total cambia significativamente.
4. Ejecuta `ruby tests/run_all.rb` para comprobar que cliente y servidor calculan la misma longitud y las 10 puertas coinciden.

---

## 5. Inclusión y licencia de audio externo
El proyecto usa audio original sintetizado con Web Audio API en [sound-engine.js](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/public/js/audio/sound-engine.js). Si deseas sustituir la música de menú o algún efecto por archivos `.ogg`/`.mp3`:
1. Verifica antes que la licencia permite uso web público y modificación/redistribución (por ejemplo CC0 o CC-BY 4.0 con atribución).
2. Registra obligatoriamente cada archivo en [LICENSES.md](file:///Users/ANA/.gemini/antigravity/scratch/cordoba-racing-team-challenge/LICENSES.md) con nombre, autor, URL, licencia, texto de atribución y fecha de consulta.
3. Coloca los archivos comprimidos en `public/assets/audio/` y cárgalos de forma asíncrona desde `SoundEngine` tras la primera interacción del usuario.

---

## 6. Copias de seguridad y mantenimiento
- El único estado persistente del sistema se guarda en `data/crt_challenge.db` (o la ruta definida en `DB_PATH`).
- Para realizar una copia de seguridad en caliente sin corrupción de SQLite:
  ```bash
  sqlite3 data/crt_challenge.db ".backup data/backup_crt.db"
  ```
- Dado que el podio diario se reinicia automáticamente a las `00:00` (`Europe/Madrid`) y elimina los días anteriores, el archivo de base de datos mantiene un tamaño muy reducido (unos pocos kilobytes).
- Limpia o rota copias antiguas periódicamente y actualiza `CACHE_NAME` en `public/sw.js` cada vez que modifiques archivos de `public/`.
