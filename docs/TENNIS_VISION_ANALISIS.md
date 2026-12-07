# Tennis-Vision → The Legends Cup: análisis antes de integrar

_7 de diciembre de 2026 · repositorio estudiado: github.com/HarshTomar1234/Tennis-Vision (commit `beef3da`)_

> **Aviso importante:** la liga que hoy gestiona TLC es de **individuales** (Pepe vs Eduardo…). Tennis-Vision **solo** está probado en individuales de televisión, y su propio README dice que los dobles «no están probados ni soportados». Diseño para los dos casos, pero el MVP mide sobre los vídeos que tenemos, que son de individuales.

## 1. Arquitectura de Tennis-Vision

Es un **programa por lotes en Python** (unas 9.200 líneas, licencia MIT) que analiza un clip corto ya grabado y saca un vídeo anotado, un CSV y un JSON. No es un servicio, no funciona en directo y **no lleva marcador**: reconstruye golpes y botes, pero no decide quién gana el punto.

```
vídeo → fps (filtro) → YOLOv8x + ByteTrack (personas) → TrackNet (bola) → ResNet-50 (14 puntos de pista)
      → filtro de pista válida → elegir 2 jugadores (filtro) → homografía → candidatos a evento
      → golpe/bote (regresión logística) → decodificación del peloteo (Viterbi con reglas)
      → filtro de suelo → Kalman → saque (por encima de la cabeza y desde el fondo)
      → física del golpe → auditoría del peloteo → 3D → salidas
```

Su mayor virtud es la **honestidad**: casi cada fase tiene un filtro que se niega a dar un número cuando no hay pruebas, y cada cifra tiene un script que la mide (`eval/`).

Cifras que publica (televisión, individuales):

| Pieza | Medido |
|---|---|
| TrackNet (bola) | da posición en el 88,6 % de fotogramas, pero solo el 42,5 % a menos de 5 px |
| Golpe vs bote | 86,4 % de acierto en clips no vistos |
| Contactos en un peloteo | 72 % encontrados, 95,9 % de los que da son reales |
| Puntos de la pista | error mediano 2,9 px |
| Velocidad | 18,5 veces más lento que tiempo real en una GTX 1050 Ti (19 s de vídeo en casi 6 min) |

## 2. Qué podemos reutilizar

| Módulo | Veredicto | Por qué |
|---|---|---|
| `utils/rally_decode.py` (gramática del peloteo, Viterbi con opción «ruido») | **Directo** | Las reglas por lado (contacto–bote–contacto, doble bote termina) valen igual en dobles |
| `utils/court_validity.py` (las líneas detectadas ¿están sobre pintura de verdad?) | **Directo** | Es justo el «sé cuándo no sé» que pides para la pista |
| Rasgos golpe/bote de `hit_bounce_classifier.py` | **Con cambios** | La idea vale; los pesos están en píxeles por fotograma de televisión: hay que reentrenarlos con nuestros vídeos |
| `serve_detector.py` (saque = golpe por encima de la cabeza y desde el fondo) | **Con cambios** | En dobles hay que saber cuál de los 2 del lado saca |
| `fps_support.py` (filtro de fotogramas por segundo) | **Idea directa** | Nuestros umbrales también dependen de los fps |
| Mini pista / homografía | **Directo** (ya tenemos la nuestra) | Geometría estándar |
| ByteTrack (seguimiento de personas) | **Directo** | MIT |
| Selección de 2 jugadores | **Reescribir** | Pensada para individuales con público alrededor; en dobles son 4 y en un club casi no hay gente |
| ResNet-50 de puntos de pista por fotograma | **No hace falta** | Con cámara fija se calibra una vez (ya lo hace TLC con 6 toques) y se vigila que no se mueva |
| Física 3D, golpes de derecha/revés | **Más adelante** | El propio repo mide revés casi al azar (54 %) |

## 3. Qué falta (y hay que construir)

1. **Motor de reglas y marcador** → ya existe en TLC (`ai-rules.js`, 15 pruebas). Falta el orden de saque y resto de **dobles**.
2. **Quién gana el punto** a partir de los eventos: bola fuera, doble bote, saque fuera del cuadro, con confianza.
3. **Let / toque de red**: Tennis-Vision no lo detecta. Hace falta ver la bola junto a la cinta de la red, y con una cámara detrás del fondo es la jugada más difícil. Hasta tener datos queda **sin implementar** y se marca a mano.
4. **Identidad de los 4 jugadores en dobles**: lado + izquierda/derecha + color de ropa, manteniéndola entre cambios de lado.
5. **Partidos enteros**: cortar 90 minutos en puntos (pausas, cambios de lado, bolas que se recogen).
6. **Servicio para TLC**: subir vídeo, cola de trabajos, eventos estructurados y avisar al terminar.
7. **Dataset propio y herramienta de etiquetado** con correcciones de los jugadores.

## 4. Problemas de rendimiento

- **Carga el vídeo entero en memoria**: 90 minutos a 1080p son más de 150.000 fotogramas, y eso no cabe. Hay que leerlo por tramos.
- **YOLOv8x en cada fotograma** es lo que más tarda, y en un club con 2–4 personas sobra: con YOLOv8n cada 3–5 fotogramas basta. Medido aquí: YOLOv8n tarda unos 110 ms por fotograma en CPU y encuentra a los dos jugadores.
- **Puntos de pista por fotograma**: innecesario con cámara fija.
- Su propio filtro: **60 fps «no está soportado»**, porque todos sus umbrales están en fotogramas. Hay que normalizar por tiempo si grabamos a 60.

## 5. Adaptaciones para dobles y amateur

- **Cámara**: fija, alta, detrás del fondo. Es lo opuesto a la televisión; mejor para medir los botes del lado cercano y peor para el lejano.
- **Jugadores**: 4. Asignación por lado de la red + posición izquierda/derecha + firma de color, comprobada a lo largo del partido. Se avisa si en un lado hay 1 o 3 personas.
- **Quién golpea**: la persona del lado correcto más cercana a la bola en el contacto, con **margen**. Si las dos del lado están a distancia parecida, el evento sale **sin jugador** y con confianza baja.
- **Reglas de dobles**: orden de saque por parejas, quién resta en cada lado y cuadro de saque de dobles en el peloteo (los pasillos cuentan).
- **Bolas sueltas** por la pista (en tierra pasa mucho): el detector de color las ve; hay que exigir movimiento coherente.
- **Superficies e iluminación**: tierra de día y de noche ahora; hay que guardar en el dataset la superficie y la luz de cada partido.

## 6. Licencias (código, pesos, datos)

| Pieza | Licencia | ¿La podemos usar en TLC? |
|---|---|---|
| Código de Tennis-Vision | **MIT** | Sí, citando la autoría |
| Pesos de TrackNet (yastrebksv) | **Sin licencia; «solo investigación»** (lo dice el propio repo, que por eso no los redistribuye) | **No para un producto.** Hay que entrenar nuestro propio TrackNet con nuestros vídeos |
| Modelo de puntos de pista (Hugging Face, derivado de TennisCourtDetector) | No verificada (la ficha de Hugging Face no es accesible desde aquí) | No lo necesitamos con cámara fija |
| **Ultralytics YOLOv8** (código y pesos) | **AGPL-3.0** | Si se ofrece como servicio a terceros, obliga a publicar el código del servicio o a pagar licencia. Alternativas permisivas: YOLOX o RT-DETR (Apache-2.0) |
| ByteTrack | MIT | Sí |
| MediaPipe | Apache-2.0 | Sí |
| THETIS (dataset de golpes) | Investigación | No para producto |

Para un uso interno entre amigos el riesgo es bajo. Para que **Dossau lo venda a otros clubs**: sin YOLO de Ultralytics y sin los pesos de TrackNet de terceros, o con licencia comercial.

## 7. Arquitectura de integración con TLC

```
Móvil en la pista ──(directo, en el propio móvil)──► Marcador IA de TLC (fase 1, ya publicado)
        │
        └─ graba el vídeo ──► subida reanudable ──► almacenamiento (Cloudflare R2 o Firebase Storage)
                                                        │
                                               cola de trabajos
                                                        ▼
                                  Servicio de visión (Python, contenedor con GPU)
                                  pista · bola · jugadores · eventos · árbitro
                                                        │  eventos JSON + fotogramas de prueba
                                                        ▼
                         /api/vision (Vercel) ──► Firestore matches/<id>.vision
                                                        ▼
                    TLC aplica los eventos al motor de reglas (ai-rules.js):
                    confianza alta → automático · media → confirmar · baja → preguntar
```

Eventos (JSON, uno por línea):
`{ type, t (s), frame, player|null, side, conf (0–1), level (alta|media|baja), evidence: {...}, reason }`
con `type` ∈ BALL_DETECTED · PLAYER_POSITION · RACKET_CONTACT · BALL_BOUNCE · BALL_OUT · FIRST_SERVE_FAULT · SECOND_SERVE_FAULT · LET · POINT_WINNER · **UNKNOWN** (cuando el sistema no sabe qué ha pasado).

## 8. Coste de procesar 90 minutos

Estimación, **no medida** en GPU (aquí solo hay CPU):

| Opción | Tiempo aprox. | Coste aprox. |
|---|---|---|
| CPU de este entorno (2 núcleos) | 20–30 h | No es viable |
| GPU alquilada por uso (T4/L4, ~0,4–0,8 $/h): bola en todos los fotogramas a 640×360 + jugadores cada 4 | 20–40 min | **≈ 0,25–0,60 $ por partido** |
| Almacenamiento del vídeo (1080p, 90 min ≈ 6–10 GB) | — | ≈ 0,10–0,15 $/mes por partido en R2 (sin coste de descarga) |
| Gratis: Kaggle (≈30 h de GPU a la semana) o Google Colab | Por lotes, a mano | 0 €, pero no sirve como servicio automático |

Conclusión: el análisis de partidos completos **no puede ser gratis y automático a la vez**. O se paga una GPU por uso (céntimos por partido), o se procesa por lotes en Kaggle o Colab.

## 9. Qué incluye el MVP (siguiente paso)

Servicio en Python (`vision-service/`) que procesa **vídeo real** sin cargarlo entero en memoria:

1. Pista detectada fotograma a fotograma (líneas) + **filtro de validez** (adaptado de Tennis-Vision).
2. Bola: detector propio (color + movimiento + compensación), con hueco para enchufar un TrackNet propio.
3. Jugadores: YOLOv8n + seguimiento, asignados por lado (y por izquierda/derecha en dobles).
4. Eventos: candidatos, golpe/bote y **decodificación del peloteo** (reutilizada de Tennis-Vision, MIT).
5. Árbitro: eventos estructurados con confianza y prueba; **UNKNOWN** cuando no hay pruebas.
6. Fotogramas de cada evento guardados para el dataset.
7. En TLC: cargar el resultado de un vídeo analizado y aplicarlo con la misma regla de confianza.

## 10. Dos repositorios más (diciembre 2026)

### philippdubach/tennis-vision — MIT
Análisis de **retransmisiones de TV** (720p/1080p, cámara de tele). Dos fases: la 1 (GPU) es un fork de `yastrebksv/TennisProject` con TrackNetV2, red de puntos de pista, YOLOv8x y CatBoost de botes; la 2 (CPU) añade postura (RTMPose), golpes (F3ED o reglas), peloteos y lectura del marcador de la tele por OCR.

| Pieza | ¿Nos sirve? | Por qué |
|---|---|---|
| Fase 1 (bola, pista, botes) | ❌ | `TennisProject` **no tiene licencia** y los pesos de TrackNetV2 son de investigación. El propio autor lo avisa. Es el mismo muro que con Tennis-Vision. |
| Detector de golpe por muñeca (`hit_detector.py`) | ✅ idea | Velocidad de muñeca × bola cerca × cambio de dirección. Integrado como `tlcvision/pose.py` (YOLOv8n-pose; RTMPose no se puede descargar desde aquí). |
| Botes por física (`bounce_physics.py`) | ≈ ya lo teníamos | Es lo que hace nuestro `candidates`: cambio de signo de la velocidad. |
| Filtro de botes fuera de la pista y separación mínima de 400 ms | ✅ idea | Útil cuando tengamos un detector neuronal de botes. |
| Peloteos (`rally.py`): «gana el último que golpea salvo que bote fuera» | ⚠️ | Regla simple; nuestro árbitro ya hace eso y además devuelve `UNKNOWN` cuando falta el último bote, en vez de dar el punto «por defecto». |
| OCR del marcador + reconciliador | ❌ directo · ✅ idea | En amateur no hay marcador de tele. Pero la idea es buena: **nuestro marcador lo ponen los jugadores**, así que cada punto ya llega etiquetado. Es la fuente del dataset. |
| F3ED (29 clases de golpe) | ❌ por ahora | Pesos de investigación y entrenado en tele. Para estadísticas de golpe, más adelante. |

### AggieSportsAnalytics/CourtCheck — sin licencia
Producto real para entrenadores de UC Davis: cámara fija por pista, vídeo subido, GPU A10G en Modal, Next.js + Supabase, informes con GPT. **No publica licencia**, así que todo su código es «todos los derechos reservados»: no copiamos nada, solo ideas. Los pesos no están en el repositorio.

Ideas que sí aplicamos o anotamos:
- **Huella de cámara**: con cámaras fijas, reconocer la pista por el fondo y reutilizar su calibración. Hecho en `tlcvision/cameras.py` (código propio): si la coincidencia no es clara, no la usa.
- **Tiempo real del fotograma**: en vídeos de móvil (fps variable) `fotograma / fps` se desvía. Ahora `t` sale de la marca de tiempo del vídeo y `summary.timestamp_drift_s` dice cuánto se desviaba.
- **Cuántos datos hacen falta**: 307 botes etiquetados → recall 0,955 en botes (validado en una sola pista; ellos mismos marcan el riesgo de sobreajuste a la geometría). Por pista, 3–4 partidos etiquetados.
- **Lecciones de su propia auditoría**: enseñaban un informe inventado cuando fallaba la generación (corregido a «no hay informe»); y suponen diestro si no se sabe, lo que da la vuelta a todas las estadísticas de un zurdo. En TLC: nunca rellenar, y pedir la mano dominante en el perfil antes de dar estadísticas de golpe.
- **Formato de peloteo** (`RALLY_TRACKING_SPEC.md`): golpes, sacador, ganador y motivo de fin (`p1_long`, `p1_wide`, `p1_net`, `winner`…). Coincide con nuestros eventos; útil para las estadísticas del Wrapped/recap cuando haya datos fiables.

### Medido tras integrar (vídeos 3 y 4)
Golpes con confianza media/alta correctos: **2 de 6 → 4 de 5** con la postura; el bote de la bola antes del saque deja de apuntarse solo. Muestra pequeña y reglas ajustadas con los mismos casos: indica la dirección, no es una precisión. El fallo principal pasa a ser la **cabeza de la raqueta confundida con la bola**, que solo arregla un detector entrenado con nuestros vídeos.
