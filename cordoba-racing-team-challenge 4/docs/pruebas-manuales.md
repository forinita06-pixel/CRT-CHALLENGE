# Lista de pruebas manuales reproducibles

Ejecuta este guion de comprobación antes de cada charla o evento presencial.

---

## 1. Juego y circuito
1. Abre la URL principal y verifica que aparecen: logotipo transparente de Córdoba Racing Team, título «Córdoba Racing Team Challenge», subtítulo «Domina el circuito. Marca el mejor tiempo.», botones «Crear sala» y «Unirse a una sala», y control de sonido visible (sin intro animada ni créditos extra).
2. Crea una sala y únete desde otras dos pestañas/dispositivos para completar 3 jugadores.
3. Comprueba que tras 10 segundos aparece la cuenta atrás «3, 2, 1, ¡YA!» y los coches arrancan desde parrilla.
4. Verifica aceleración progresiva, frenada clara, marcha atrás limitada y giro predecible con `WASD` y con las flechas (comprobando que la página no hace *scroll* al pulsar flechas).
5. Salte al césped y a la grava: comprueba pérdida notable de velocidad. Permanece fuera ~3 segundos o quédate atascado contra una barrera y confirma la recolocación automática en el último punto de control con aviso en pantalla.
6. Completa la vuelta de práctica: verifica que al cruzar la meta empieza automáticamente la vuelta `1/2` sin detener el coche.
7. En la vuelta `1/2`, completa todos los puntos de control y cruza la meta. Comprueba que en la vuelta `2/2` aparece tu **fantasma personal** semitransparente sin colisionar y sin mostrar diferencias numéricas de tiempo.
8. Repite una partida invalidando la vuelta `1/2` (recortando una curva/saltando un punto de control): comprueba el aviso **«¡Vuelta invalidada!»** y verifica que en la vuelta `2/2` **no** aparece fantasma.

---

## 2. Multijugador, podios y reconexión
1. Comprueba asignación automática de colores: 1.º Verde, 2.º Azul, 3.º Rojo (sin pantalla de selección) y que en pista no se ven los coches rivales, pero sí su posición/mejor tiempo en la clasificación lateral.
2. Intenta unir un 4.º jugador a una sala completa: debe ser rechazado con aviso claro.
3. Crea 5 salas simultáneas (15 jugadores): comprueba que son independientes y al intentar crear una 6.ª sala aparece el límite de capacidad.
4. En plena carrera, recarga o desconecta brevemente el navegador del jugador 2: comprueba que los otros 2 continúan sin pausas, y al reconectar el jugador 2 recupera su plaza, vuelta y último punto de control válido sin duplicarse.
5. Cuando el primer jugador termine la vuelta `2/2`, verifica el podio provisional y la cuenta de `60` segundos para el resto.
6. Al finalizar todos, comprueba el podio definitivo (confeti, sonido de celebración, destacado del ganador), los botones **«Revancha»** (mismos 3 jugadores/colores) y **«Nueva sala»** (código nuevo, partida anterior cerrada), y la actualización del **Podio diario**.

---

## 3. Privacidad y seguridad
1. Prueba apodos vacíos, de 1 carácter, de más de 16 caracteres, insultos en español (con tildes/números) y cadenas como `<script>alert(1)</script>`: todos deben ser rechazados con mensaje claro.
2. Introduce un código de sala inexistente: debe mostrarse error claro.
3. Verifica mediante consola de desarrollador (`Network`) que la pestaña no envía ni almacena datos personales ni secretos.

---

## 4. Compatibilidad multiplataforma
1. Prueba en **Chrome**, **Edge**, **Safari** (macOS/iOS) y **Firefox**.
2. En **Android** y **iPhone/iPad**:
   - En vertical durante la sala/carrera debe aparecer el aviso pidiendo girar a horizontal.
   - En horizontal, comprueba el manejo fluido con la ruletita direccional 360° (arrastrar en todas las direcciones sin zoom accidental ni selección de texto).
3. En un dispositivo modesto o ventana pequeña, verifica que las partículas/efectos se reducen si baja la tasa de fotogramas sin alterar los cronómetros.

---

## 5. Modo local sin conexión (emergencia)
1. Pulsa **«Modo local sin conexión (3 jugadores en un ordenador)»** (incluso tras desconectar el Wi-Fi una vez cargada la web o ejecutando `iniciar-local.command`).
2. En una ventana estrecha (`< 980 px`), comprueba la advertencia clara de resolución insuficiente.
3. En monitor panorámico, prueba pulsar a la vez `W + ↑ + I` y giros en la pantalla previa de teclado; comprueba la opción **«Reasignar»**.
4. Inicia la carrera local y verifica las 3 columnas verticales independientes (Verde izquierda, Azul centro, Rojo derecha), sus 3 cámaras, cronómetros, fantasmas, podio local y que **no** altera el podio diario global.
