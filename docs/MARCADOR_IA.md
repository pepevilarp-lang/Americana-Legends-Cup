# TLC · Marcador IA (AI Tennis Referee) — propuesta técnica y estado real

_Última revisión: 7 de diciembre de 2026_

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
      │  640×360, ~30 fps, todo en el propio móvil (el vídeo no se sube a ningún sitio)
      ▼
ai-vision.js ── calibración 6 puntos → homografía imagen ↔ pista (metros)
             ── bola: color amarillo + movimiento entre 3 fotogramas + compensación de vibración
             ── seguimiento por tramos coherentes (sin zigzags imposibles)
             ── eventos: botes y golpes (cambios bruscos de trayectoria) proyectados a la pista
             ── juez: propone {ganador, motivo, confianza alta/media/baja}
      ▼
ai-live.js ── ALTA → se apunta sola (con «Deshacer») · MEDIA → pide confirmar · BAJA → pregunta
           ── botones manuales siempre disponibles (punto, falta, let, deshacer)
      ▼
ai-rules.js ── motor de reglas determinista: 15-30-40, iguales/ventaja, tie-break, super TB,
               orden de saque, 1.º/2.º saque, let, doble falta, cambios de lado, estadísticas
      ▼
Firestore matches/<id>  { status, sets, ai: { st (estado completo), log (cada decisión) } }
      ▼
Espectadores (ficha del partido: «En juego · 30-15 · saca Pepe»), avisos, clasificación, crónica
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

Medido con `tests/ai-vision-video.js` (mismo código que corre en el móvil) sobre los dos vídeos de La Americana (1024×576, 30 fps, grabados a mano):

| Vídeo | Fotogramas | Con bola seguida | Tiempo por fotograma (servidor) |
|---|---|---|---|
| Punto 1 (saque + peloteo) | 420 | 36 % | ~24 ms |
| Punto 2 (saque + peloteo) | 329 | 58 % | ~21 ms |

Lectura honesta:
- La bola del lado de la cámara se sigue razonablemente; la del fondo contrario mide 2–3 píxeles y se pierde.
- Los vídeos están grabados **a mano**: el movimiento de la cámara genera falsos positivos aunque se compense.
- **Con estos datos el juez casi siempre devuelve confianza baja o media → pregunta al jugador.** Es el comportamiento correcto: no se inventa puntos.

Qué mejoraría más, por orden:
1. Cámara **fija** (trípode o valla), lo más **alta** posible, centrada detrás del fondo.
2. Más resolución y 60 fps.
3. Fase 2: red neuronal específica para la bola (TrackNet en el móvil con ONNX/WebGPU, o en servidor).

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
