# TLC · Marcador IA (AI Tennis Referee) — propuesta técnica y estado real

_Última revisión: 8 de diciembre de 2026_

> **Primera versión (8 dic. 2026): repeticiones APAGADAS** (`REPLAYS = false` en `tlc-score.js`, un solo interruptor para el móvil que graba y los que miran). El móvil que graba no guarda imágenes ni hace clips; el espectador no tiene pestaña «Repeticiones» ni «Últimas jugadas». Prioridad: que líneas, bola y jugadores se detecten bien. Se vuelven a activar poniendo `true` ahí.

## 1. Cómo es TLC hoy (lo que condiciona el diseño)

- **App**: PWA estática (HTML + JS sin framework) en Vercel. Ficheros: `app.js` (núcleo, marcador manual `liveAdd`), `extras.js` (avisos, registro), `agenda*.js`, `recap*.js`…
- **Datos**: Firebase Auth + Firestore. Cada partido es un documento `matches/<id>` con `sets: [{a,b,tb?,st?}]` y `status` (`live`, `done`, `wo`). Todos los miembros leen y escriben partidos en tiempo real, así que quien mira la app ve el marcador al instante.
- **Formato de la liga**: 2 sets a 6 juegos (tie-break a 7 en 6-6); con 1-1, super tie-break a 10.
- **Servidor**: funciones de Vercel en `/api` (avisos, cron diario, estadísticas). Plan gratuito.
- **Avisos**: al empezar el directo, en cada set y al final ya salen solos (`extras.js`).

Conclusión: el Marcador IA debe ser **una pieza más de la ficha del partido** que escribe en el mismo documento `matches/<id>`. Así el modo espectador, los avisos, la clasificación y la crónica funcionan sin cambios.

## 2. Arquitectura elegida (y por qué)

```
Cámara del móvil (o vídeo grabado)
      │  640×360, ~30 fps, todo en el propio móvil
      ▼
ai-vision.js ── calibración 4–6 toques → homografía imagen ↔ pista (metros)
             ── ajuste fino a las líneas blancas (cientos de puntos: corrige el error del dedo)
             ── bola: color + movimiento entre 3 fotogramas, movimiento de la cámara ajustado al píxel,
                saturación y aislamiento (descarta raqueta y bordes de línea), búsqueda fina cerca de la previsión
             ── seguimiento por tramos coherentes · eventos: botes y golpes proyectados a la pista
             ── juez: sigue el punto como un árbitro (saque al cuadro cruzado, red, fuera, doble bote, ace)
      ▼
ai-live.js ── cámara del partido: ALTA → se apunta sola · MEDIA → confirmar · BAJA → pregunta;
              botones siempre a mano; un clip por punto (repeticiones); retransmisión
      ▼
ai-rules.js ── motor de reglas determinista (15-30-40, tie-break, super TB, saque, cambios de lado)
tlc-score.js ── marcador compartido en Firestore (transacciones, deshacer, historial punto a punto)
tlc-stats.js ── estadísticas medidas con el marcador (saque, resto, bolas de break, dominio, sets)
tlc-live.js ── TLC LIVE: vídeo de móvil a móvil, Match Center, repeticiones para los espectadores
```

**Por qué así y no otra cosa**

| Opción | Veredicto |
|---|---|
| Enviar el vídeo a un LLM | Descartado: latencia de segundos, coste por partido alto, y un LLM no mide botes al centímetro. |
| Enviar el vídeo a un servidor con GPU (YOLO/TrackNet) | Mejor detección, pero cuesta dinero por partido y necesita buena subida desde la pista. Queda para la Fase 2 si los datos lo justifican. |
| **Visión clásica en el móvil** (elegida para la Fase 1) | Gratis, sin latencia de red y con privacidad (el vídeo no sale del móvil). Funciona en cualquier navegador moderno. Es menos precisa que una red neuronal con la bola lejana. |
| YOLO genérico (clase «sports ball») | Falla con bolas de 2–5 píxeles, que es lo normal en el fondo contrario. No compensa su peso en el móvil. |
| TrackNet (red específica de tenis) | Es la candidata para la Fase 2: sigue bolas pequeñas y borrosas. Hay que validar el modelo exportado a ONNX/WebGPU en móviles reales. |

**Coste por partido**: 0 € (todo en el móvil y Firestore en su capa gratuita).
**Latencia**: la propuesta llega 1,5 s después de que la bola desaparezca (fin del punto).
**Batería**: alta, porque procesa 30 fotogramas por segundo; la app pide enchufar el móvil.

## 3. Qué está implementado (Fase 1) — y qué NO

| Capacidad | Estado |
|---|---|
| Motor de reglas completo (puntos, iguales, TB, super TB, saque, 2.º saque, let, doble falta, cambios de lado) | ✅ Hecho, 15 pruebas automáticas |
| Estadísticas: % 1.º saque, ganados con 1.º/2.º, dobles faltas, aces (si se marcan), puntos al resto, rachas | ✅ Calculadas por el motor y guardadas en el partido |
| Cámara, calibración de 6 puntos (pueden saltarse los que no se ven) con comprobación de error | ✅ |
| Detección y seguimiento de la bola en el móvil | ⚠️ Funciona en la mitad de la pista cercana con cámara quieta; **falla a menudo en el fondo contrario** |
| Botes y golpes | ⚠️ Detecta muchos, con falsos positivos |
| Saque dentro/fuera, bola fuera, doble bote | ⚠️ Lógica hecha y probada; la fiabilidad depende de la detección |
| Sistema de confianza (alta/media/baja) y confirmación | ✅ Nunca apunta sola con confianza media o baja |
| Corrección del último punto, control manual total | ✅ |
| Modo espectador | ✅ Juego en curso y quién saca, en la ficha del partido |
| Registro de cada decisión para medir y mejorar la IA | ✅ `matches/<id>.ai.log` + `tools/ai-eval.js` |
| Let detectado por la IA (red en el saque) | ❌ No implementado: se marca a mano |
| Toque de red, winners, tipos de golpe, identificar al jugador | ❌ No implementado |
| Aces automáticos | ❌ No implementado |
| Aprendizaje automático del modelo | ❌ No existe todavía (ver §5): hoy se guardan los datos para poder hacerlo |

## 4. Resultados reales con los vídeos de prueba

Medido con `tests/ai-vision-video.js` (mismo código y misma resolución que en el móvil, 640×360) sobre los dos vídeos de La Americana (grabados a mano). «Correctas» = posiciones de la trayectoria que, revisadas a ojo, son de verdad la bola (muestras de 35–48 por vídeo).

| | Antes (nov. 2026) | Ahora (dic. 2026) |
|---|---|---|
| Posiciones correctas de la trayectoria | 57 % (v3) · 67 % (v4) | **95 % · 90 %** |
| Fotogramas con bola bien seguida (cobertura × acierto) | 9,5 % · 10,4 % | 9,5 % · 12,3 % |
| Falsos positivos principales | cordaje de la raqueta, bordes de línea | casi ninguno |
| Tiempo por fotograma (servidor) | ~8 ms | ~12 ms |

Calibración con toques imprecisos (±6 px, como un dedo en el móvil), comparada con la calibración automática: error medio en las líneas **4,9 → 1,0 px** (v3) y **6,7 → 1,6 px** (v4); en el suelo, en el peor de tres puntos de control (incluido el fondo lejano), **140 → 46 cm** y **122 → 43 cm**. El ajuste se aplica en 46 de 47 y 55 de 57 pruebas; en 6 queda algo peor que sin ajustar. Ya no se rechazan calibraciones por unos píxeles de error.

Lectura honesta:
- Lo que se ve ahora es casi siempre la bola, pero se sigue viendo en pocos fotogramas: la bola del fondo mide 1–2 píxeles a 640×360 y los vídeos están grabados a mano.
- **El juez sigue devolviendo casi siempre confianza baja o media → pregunta.** Es lo correcto.
- El servicio de visión en Python mantiene su detector: probé los mismos filtros y perdía golpes reales, así que no se cambió.

### Mando del jugador (8 dic. 2026)

Si juegan Pepe y Edu y el móvil de Pepe graba (arriba, fijo), el móvil de Edu detecta que está jugando ese partido en directo y le abre el **Mando** (una vez por partido; luego, botón «Estás jugando · Mando»): marcador grande, punto a punto (punto, falta, doble falta, ace, let, deshacer, «¿cómo acabó?») y **Corregir marcador** (sets acabados, juegos, puntos 0/15/30/40/AD o números en el tie-break, quién saca y quién está en el lado del móvil que graba). `R.edit()` valida el marcador («Con 6-2 el set ya habría acabado») y conserva las estadísticas; la corrección se puede deshacer. Si mientras corriges otro móvil apunta un punto, no se pisa: avisa para revisar.

### Regla de oro: los resultados no se tocan (8 dic. 2026)

El marcador compartido, la IA, el mando, el árbitro y el directo **nunca** cambian el resultado de un partido terminado (estado y sets de un partido «done» o «wo»). Solo el formulario «Meter / Corregir resultado» puede hacerlo. Hay dos redes:
1. `commit()` rechaza cualquier orden sobre un partido con resultado, y no arranca de 0-0 un partido que ya tiene juegos con el marcador clásico.
2. `patch()`, por donde pasa todo lo que escriben estos módulos, comprueba `keepsResult()` antes de guardar.

Origen: el 8 de diciembre se perdió el resultado de Joan–Marcos (Pepe lo volvió a meter). Causa probable: el botón «Llevar el marcador (árbitro)» salía en partidos llevados con el marcador clásico, o un mando abierto escribió encima tras guardar el resultado.

### Árbitro y conexión al directo (8 dic. 2026)

- **Árbitro**: cualquiera de la liga puede llevar el marcador (`m.ref = {id, at}`).
  - Desde la ficha, si nadie lo ha empezado: «Llevar el marcador (árbitro)», sin cámara. Elige quién saca y se abre el mando.
  - Desde el directo: «Hacerme árbitro». Si ya hay otro, «Relevar al árbitro» con doble toque; al relevado se le cierra el mando y se le avisa.
  - Los jugadores siguen pudiendo corregir. Si hay árbitro, su mando no se les abre solo.
  - Cualquiera de la liga puede retransmitir con su móvil.
- **Directo**: el espectador ve en qué fase está («Avisando al móvil que graba…», «no responde: que tenga la pantalla encendida», «vuestras redes no dejan conectar…») con «Reintentar ahora», en vez de «Conectando…» para siempre.
  - El móvil que graba vuelve a pedir «pantalla encendida» al volver a la app.
  - **Falta un servidor de relevo (TURN)**: sin él, con datos móviles a menudo no conecta. `/api/ice` lo usa si existen `CF_TURN_KEY_ID` y `CF_TURN_API_TOKEN` (Cloudflare Realtime TURN, 1.000 GB/mes gratis).

### Lo que se oye (8 dic. 2026) · `ai-audio.js`

Todo dentro del móvil: el audio no se graba ni se envía.
- **Golpes por sonido** (`HitDetector`): impacto de raqueta = «pop» agudo y corto (1,5–8 kHz, sube > 6 dB en 15 ms, > 12 dB sobre el fondo). Con los vídeos de la liga: el saque de Álvaro y los 7 golpes de Marcos (jugador cercano) se detectan; los del jugador lejano, más flojos y con alguna falsa alarma. Uso: el punto no se cierra mientras se oyen golpes (hasta 9 s sin ver la bola).
- **Lo que se canta**, en castellano y en catalán (Vosk, sin conexión, vocabulario cerrado, un reconocedor por idioma): «quince–treinta» / «quinze–trenta», «iguales», «ventaja (al saque / al resto / nombre)», «juego», «fuera», «falta», «segunda», «doble falta», «let». Un marcador cantado se compara con el que saldría si gana cada uno (`whoByCall`); repetir el marcador actual no cuenta (`sameAsNow`). En el tie-break el orden de los números es dudoso: se confirma.
- **Segundo saque**: si el mismo jugador vuelve a sacar desde la misma mitad sin que cambie el marcador, el primero fue falta; si cambia de mitad, se jugó un punto.
- **combine()**: lo cantado manda (si la cámara no contradice → ALTA, se apunta solo con Deshacer; si contradice → se confirma). «Fuera» tras el último golpe → punto para el otro.
- Modelos: `/models/vosk-model-small-es.tar.gz` y `/models/vosk-model-small-ca.tar.gz` (Apache-2.0). Probado con voz sintética mezclada con ruido de pista (hasta 0 dB): cada modelo entiende su idioma; lo que el otro modelo oye mal casi nunca cuadra con el marcador y, si dos frases señalan ganadores distintos, no se decide por la voz.

### Dos puntos completos con resultado conocido (7 dic. 2026)

Vídeos de la liga con el ganador conocido: (1) saca Álvaro, lado de la cámara, y gana Álvaro; (2) saca Joan, lado contrario, y gana Marcos, lado de la cámara. Grabados **a mano siguiendo al jugador, con zoom** (el 1 en vertical y con cambio de objetivo), y llegan comprimidos (1024×576, ~1 Mbit/s).

| | Vídeo 1 | Vídeo 2 |
|---|---|---|
| Cámara fija virtual (cada fotograma llevado a uno de referencia, SIFT + RANSAC) | 876/876 fotogramas | 945/945 fotogramas |
| Fotogramas con bola | 31 % → **13 %** al quitar las bolas paradas | 6 % |
| Juez **antes** | «Falta de saque», confianza media ❌ | «Saque fuera del cuadro (590 cm)», media ❌ |
| Juez **ahora** | No decide, pregunta ✅ | No decide, pregunta ✅ |
| Golpes por sonido (prueba fuera de la app) | detecta el saque (1,16 s) | 7/7 golpes del jugador cercano; los del lejano más flojos y con falsas alarmas |

Fallos encontrados y corregidos:
- (8 dic.) Con el vídeo en mano de la liga, el juez proponía «Saque fuera del cuadro (566 cm)» con confianza **media** a partir de un bote falso de **antes** del saque. Ahora, si no se ha visto el golpe de saque o el bote cae a más de 2,5 m del cuadro, la falta de saque se propone con confianza **baja** (pregunta). Antes → después en los dos tramos medidos: media → baja; nada más cambia.
- El juez tomaba un bote de **mitad de punto** (15–18 s después) como el bote del saque. Ahora el tiempo cuenta: un saque bota antes de 1,6 s, y tras 2,5 s sin eventos se da la bola por perdida hasta el siguiente golpe (`judge(…, { start, fps })`).
- La app cerraba el punto tras **1,5 s sin ver la bola**: el punto 1 se habría partido en 7 trozos y habría preguntado quién ganó a los 1,2 s. Ahora son 3,5 s, medidos en tiempo y no en fotogramas.
- Las **bolas de repuesto en el suelo** se colaban como botes cuando la cámara se mueve. Una bola que sigue en el mismo sitio 1,5 s está parada: se ignora y se anulan los eventos que dio antes (`e.void`). Una bola que viene de cara a la cámara también se mueve poco en la imagen, pero menos de 1 s, así que no se confunde.

Qué mejoraría más, por orden:
1. Cámara **fija**, **alta** y centrada detrás del fondo.
2. Detector neuronal propio (TrackNet entrenado con partidos de la liga, ver `training/`).
3. Más resolución para la mitad lejana (ahora se analiza a 640×360 para no fundir la batería).

## 5. Aprendizaje: cómo mejora de verdad (no «por guardar partidos»)

1. **Recogida**: cada punto guarda en `ai.log` lo que vio la IA (eventos con su posición en la pista, cobertura), su propuesta (ganador, motivo, confianza) y la **decisión final** (automática, confirmada, corregida, manual, deshecha). Una corrección de un jugador es una **etiqueta**.
2. **Evaluación**: `node tools/ai-eval.js datos.json` calcula la precisión por nivel de confianza y cuántos puntos automáticos hubo que deshacer. Esta es la métrica que decide.
3. **Conjunto etiquetado**: `--export ejemplos.jsonl` produce un ejemplo por punto (entrada + etiqueta).
4. **Ajuste fuera de producción**: con esos ejemplos se ajustan los umbrales del juez y, en Fase 2, se entrena o afina el detector. Para entrenar el detector hacen falta además **fotogramas** con la bola marcada; hoy NO se guardan imágenes (privacidad y coste). Para tenerlos habría que activar, con permiso, la subida de clips cortos de los puntos corregidos.
5. **Publicación controlada**: un modelo o umbral nuevo solo se publica si, sobre el conjunto guardado, **no empeora** la tasa de «automáticos deshechos» y mejora la precisión de confianza media. Se prueba primero con vídeos grabados (botón «Probar con un vídeo grabado»).

## 6. Fases

- **Fase 1 (esta entrega)**: cámara, calibración, detección básica, motor de reglas completo, marcador automático solo con confianza alta, confirmación en el resto, espectadores, registro para evaluar.
- **Fase 2**: detector neuronal de bola (TrackNet), detección de red/let, mejor dentro/fuera, aces; calibración automática (las líneas ya se detectan en el prototipo de Python).
- **Fase 3**: informe de partido y evolución en el perfil de cada jugador con las estadísticas del motor.
- **Fase 4**: evaluación continua, ajuste de modelos con el conjunto etiquetado, patrones de juego.

## 7. Cómo probarlo

1. Ficha de un partido sin resultado → **🤖 Marcador IA**.
2. **Probar con un vídeo grabado** (o la cámara) → tocar los puntos de calibración (o «No se ve, saltar») → comprobar las líneas verdes.
3. Elegir quién está en el lado de la cámara y quién saca → **Empezar**.
4. Las propuestas aparecen abajo; los botones grandes apuntan el punto a mano en cualquier momento.

Pruebas automáticas:
```
node tests/ai-rules.test.js           # reglas
node tests/ai-vision.test.js          # geometría y juez
node tests/ai-vision-video.js video.mp4 '[[x,y]|null ×6]'   # visión con vídeo real
```

## Calibración automática (sin toques)
- Al entrar en la calibración se busca la pista sola (en segundo plano, 2–4 s) y se comprueba en otro fotograma un segundo después (cámara quieta). Si encaja, se enseña en verde: «Sí, encaja» o «No, la marco yo». Si no la encuentra, se pasa a los toques de siempre.
- Método: píxeles de línea con suelo de pista a ambos lados → Hough → hipótesis 2×2 líneas ↔ líneas del modelo → puntuación en píxeles de pantalla → `refineCalib`. Se rechaza si el ajuste a las líneas no se sostiene (soporte < 0,6 o < 50 % de las líneas encajando).
- Medido con los vídeos de la liga (640×360): 9 de 10 fotogramas correctos; los que no se pueden resolver (móvil en la mano, vídeo vertical lejano) se rechazan en vez de dar una calibración mala. La retransmisión de v7 coincide con la referencia a 0,1 px.
- Idea tomada como inspiración (sin copiar código) de Namitagr1/realtime-tennis-analysis, que no tiene licencia.

## Jugadores (experimental, solo administrador)
- `ai-players.js`: fondo aprendido a 320×180 → manchas → pies en metros con la homografía; filtros de pista, tamaño de persona según la distancia y uno por mitad; suavizado, saltos imposibles descartados, mínimo de 35 cm para sumar metros; velocidad punta sobre 1 s; aviso de cambio de lado por el color de la camiseta.
- Solo se ve en el modo de depuración del administrador. No guarda nada ni toca el marcador.
- Validación con la grabación del partido Ballester–Villar (cámara fija, 140 s, 640×360 a 10 fps): calibración automática 95 %; jugador del fondo bien en 6 de 6 fotogramas revisados; jugador cercano bien en 5 de 6 (el fallo: un recogepelotas corriendo por la banda). Velocidad punta 4,3–4,5 m/s (realista). Sombras (y el suelo que dejan al irse) filtradas.

### Guardado por partido y ficha (solo administrador)
- En el modo IA, con la pista calibrada, se apuntan metros, velocidad punta y mapa de calor **por jugador** (el marcador dice quién está en cada mitad, así que sigue bien tras los cambios de lado).
- Se guarda en el partido en su propio campo `pl` cada minuto, al terminar y al salir, sumando sesiones anteriores. Pasa por `patch()` con `keepsResult`: nunca toca el resultado ni el marcador.
- En la ficha del partido, tarjeta «Mapa de calor» solo para el administrador: pista de tierra a vista de dron (`court-heat.js`, generada en canvas, sin imágenes externas) con el calor de cada jugador en su mitad, metros, punta en km/h y barras de % detrás del fondo / cerca de la red / en su lado izquierdo.

## Marcador del árbitro (mando) — como un juez de silla
- **Arriba, el marcador cantado** (`R.call`): primero el que saca («30-15», «0-15»), «Quince iguales», «Iguales», «Ventaja Pepe», «Tie-break · 3-2 Pepe»; y «Bola de break/juego/set/partido».
- **Quién saca y desde dónde** (`R.serveInfo`): «Saca Eduardo · desde la izquierda»; en el tie-break, cuántos puntos le quedan sacando.
- **Lo que acaba de pasar** (`R.events`): «Juego Pepe · rotura · 3-2 Pepe», «Cambio de lado», «Set para Pepe · 6-4», «6-6: tie-break a 7…», «1-1 en sets: super tie-break a 10…», «Juego, set y partido», «Doble falta de…», «Ace de…».
- **Solo cinco opciones** (decisión de Pepe): saque → **Ace** / **Doble falta** (un toque); punto → **Punto X**; y, opcional, «¿cómo ganó X el punto?» → **Winner** / **Error forzado** / **Error no forzado** (el error es de quien pierde el punto). Se quitan Falta suelta, Let, Fuera y Red.
- **Estadísticas**: nueva sección «Cómo acabaron los puntos» (winners, errores no forzados y forzados por jugador). «1.er saque dentro» solo aparece si hay faltas sueltas (las de la IA).
- **Deshacer dice qué deshace** («↩ Deshacer: punto Pepe»).
- **Cola de toques**: cada toque se ve al momento («guardando…») y se guarda en orden; tocar rápido o con poca cobertura no pierde puntos (24 toques a 60 ms → 24 puntos). Si otro móvil cambia el marcador en medio, se para y avisa de cuántos toques no se apuntaron.
- **Cantar el marcador** (opcional, botón en el mando): la voz del propio móvil dice el marcador y los avisos. Gratis.

### Calibración en el club (10-12-2026)
- En la pista del Real Club de Polo la calibración automática fallaba: con la tierra muy roja (S≈0,8) y las líneas finas y con polvo, las líneas salen **rosadas** (S≈0,6) y el detector solo aceptaba líneas con S < 0,42. Ahora la línea es «más clara y menos saturada que el suelo de al lado» (relativo), también en el ajuste fino. Soporte mínimo 0,45 (el club da 0,55; los vídeos de prueba ahora 0,92–0,96). Prueba nueva con líneas rosadas de 1 px sobre tierra muy roja (falla con el código anterior).
- Con toques: los textos dicen izquierda/derecha **en la pantalla** (en el club se marcaron al revés las esquinas del fondo de arriba) y una mini pista enseña el punto a tocar. Se probó un «imán» al cruce de líneas, pero las sombras de la valla crean cruces falsos y lo empeoraba: descartado.
