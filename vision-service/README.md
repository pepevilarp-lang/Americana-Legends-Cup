# TLC Vision · servicio de visión (MVP)

**TLC se juega a individuales**: es el modo por defecto (un jugador por lado; si la cámara ve a más gente, se sigue solo al jugador que lleva más tiempo dentro de la pista). `--doubles` queda para el futuro.

Analiza un **vídeo real** de un partido y devuelve **eventos estructurados** que el motor de reglas de TLC (`ai-rules.js`) convierte en marcador. La visión no decide el marcador: propone eventos con su confianza y sus pruebas, y el motor aplica las reglas. Cuando no hay pruebas, sale `UNKNOWN`.

Partes del diseño vienen de [Tennis-Vision](https://github.com/HarshTomar1234/Tennis-Vision) (MIT):
- `tlcvision/third_party/rally_decode.py`, copiado sin cambios: gramática del peloteo resuelta con Viterbi.
- La idea del filtro de pista válida («las líneas están sobre pintura»).

De [philippdubach/tennis-vision](https://github.com/philippdubach/tennis-vision) (MIT): la idea de probar un golpe con la **muñeca** (velocidad × cercanía a la bola), en `tlcvision/pose.py`.
De [CourtCheck](https://github.com/AggieSportsAnalytics/CourtCheck) (sin licencia: solo ideas, ningún código): **reconocer la cámara fija** por el fondo y reutilizar su calibración (`tlcvision/cameras.py`), y usar las **marcas de tiempo del vídeo** en vez de fotograma/fps.

Análisis completo: `../docs/TENNIS_VISION_ANALISIS.md`.

## Uso

```bash
pip install -r requirements.txt
python -m tlcvision analyze partido.mp4 --out salida/ [--yolo yolov8n.pt] [--pose yolov8n-pose.pt] [--doubles] \
       [--calib calib.json | --cameras cameras.json] [--annotate]
# salida/events.jsonl · salida/summary.json · salida/evidence/*.jpg · salida/annotated.mp4

# cámara fija del club: se calibra UNA vez y después se reconoce sola en cada vídeo
python -m tlcvision register-camera prueba_pista1.mp4 --name pista1 --calib calib_pista1.json --cameras cameras.json
```

Servicio web (contenedor con GPU de pago por uso o cualquier servidor):

```bash
docker build -t tlc-vision . && docker run -p 8080:8080 -e TLC_VISION_KEY=… [-e TLC_POSE=/app/models/yolov8n-pose.pt] [-e TLC_CAMERAS=/app/models/cameras.json] -v $PWD/models:/app/models tlc-vision
# POST /jobs (video, match, doubles, calib) → {job}   ·   GET /jobs/{job} → estado + eventos
```

En TLC: **Marcador IA → 📥 Análisis de vídeo** carga el `events.jsonl` (o la respuesta del servicio). Las decisiones de confianza alta se apuntan solas, las de confianza media se confirman y las de baja o `UNKNOWN` se preguntan.

## Eventos

`{type, frame, t, conf (0–1), level (alta|media|baja), reason, player?, side?, evidence, evidence_frame}`

| type | Estado |
|---|---|
| BALL_DETECTED, PLAYER_POSITION | ✅ |
| RACKET_CONTACT (con jugador: lado y, en dobles, izq/der) | ✅ ⚠️ precisión baja (ver abajo) |
| BALL_BOUNCE, BALL_OUT (con margen e incertidumbre en cm) | ✅ ⚠️ |
| FIRST_SERVE_FAULT / SECOND_SERVE_FAULT | ✅ lógica · ⚠️ depende de ver el bote del saque |
| POINT_WINNER | Solo con confianza ≥ media; si no, `UNKNOWN` |
| **LET** | ❌ **No implementado** (necesita ver la bola tocar la cinta: datos y otra cámara) |
| UNKNOWN | ✅ cuando no hay pruebas: el sistema dice que no sabe |

## Resultados medidos con vídeo real (vídeos de La Americana, 1024×576, 30 fps, grabados a mano)

| | Vídeo 3 (14 s) | Vídeo 4 (11 s) |
|---|---|---|
| Fotogramas con pista válida | 97 % | 100 % |
| Fotogramas con bola seguida | 42 % | 25 % |
| Eventos golpe/bote | 9 | 4 |
| Ganadores de punto dados | **0** (todo `UNKNOWN`) | **0** (todo `UNKNOWN`) |
| Tiempo en CPU (2 núcleos), con jugadores | 38 s | 32 s |

Revisión a ojo de los fotogramas de prueba:
- **Vídeo 4:** 3 de los 4 eventos son correctos (bote antes de la derecha y dos golpes). El cuarto «bote» es en realidad la bola en la raqueta.
- **Vídeo 3:** aproximadamente la mitad de los golpes y botes son correctos. Varios «botes» son en realidad la bola en la raqueta, y hay un «fuera» falso. Ese «fuera» sale con confianza baja, así que el sistema **no concede el punto**.

### Con postura (`--pose`, diciembre 2026)

Revisando a ojo cada golpe en vídeo 3 y 4 (recortes ±4 fotogramas):

| Golpes con confianza media o alta | Sin postura | Con postura |
|---|---|---|
| Correctos / revisados | 2 de 6 | 4 de 5 |
| Bote previo al saque tomado por golpe (v3) | 0,85 → se apuntaba solo | 0,55 → se pregunta |
| Coste extra en CPU | — | 6 s (v3), 2 s (v4) |

Ojo: **son 11 casos**, y las reglas de `pose.logit` se ajustaron con esos mismos casos. Es una mejora real en estos clips, no una cifra de precisión. Los botes siguen mal por otra causa: el detector de bola confunde la **cabeza de la raqueta** con la bola (v3 f248, f259, f324). Eso no lo arregla la postura; lo arregla un detector neuronal entrenado (punto 1).

Las cámaras fijas no se han podido validar con vídeo real (todos los clips son a mano): con ellos el reconocimiento dice «no reconocida», que es lo correcto.

Lo que más falla, por orden:
1. **La bola en el campo contrario** (2–3 píxeles en estos vídeos). Hace falta un detector neuronal entrenado con nuestros vídeos (TrackNet propio) y más resolución.
2. **Cámara en mano**: el filtro de pista detecta los movimientos fuertes y deja de medir, pero la cámara tiene que ir fija.
3. Distinguir **golpe y bote** cerca del jugador, que es donde la bola cambia de dirección por las dos cosas.

## Pruebas

```bash
PYTHONPATH=. python3 tests/test_referee.py                     # reglas del árbitro
PYTHONPATH=. python3 tests/test_pose.py                        # reglas de postura (con los casos reales medidos)
PYTHONPATH=. python3 tests/test_cameras.py                     # reconocimiento de cámara fija
PYTHONPATH=. python3 tests/test_players.py                     # individuales: un jugador por lado
TLC_VIDEO=partido.mp4 PYTHONPATH=. python3 tests/test_real_video.py   # vídeo real: formato y «ningún ganador sin pruebas»
```

## Dataset y entrenamiento (cómo mejora)

Cada análisis deja, por evento, el **fotograma de prueba** (`evidence/`), la trayectoria, la confianza y el motivo. En TLC cada decisión queda registrada en el partido (`ai.log`): propuesta, confirmación o corrección. Así se forma el dataset:

1. **Etiquetas**: lo que los jugadores confirman o corrigen (quién ganó, falta sí/no). Es la versión TLC del «reconciliador» de philippdubach/tennis-vision, que en la tele lee el marcador por OCR para saber si un saque fue ace o doble falta: aquí el marcador lo ponen los jugadores en la app, así que cada punto llega ya con su resultado real y sirve para etiquetar el peloteo sin trabajo extra.
2. **Imágenes**: los fotogramas de prueba más los vecinos; las posiciones de bola se corrigen a mano con una herramienta de etiquetado (por hacer, partiendo de `tools/label_shots.py` de Tennis-Vision).
3. **Cuánto hace falta**: CourtCheck reentrenó su detector de botes con **307 botes etiquetados** y pasó a 0,955 de recall (validado solo en una pista). Orden de magnitud para nosotros: 3–4 partidos etiquetados por pista para botes; la bola (TrackNet) necesita más.
4. **Entrenamiento fuera de producción**: TrackNet propio (pesos nuestros, sin la restricción de «solo investigación») y reajuste de los umbrales golpe/bote.
5. **Validación**: un modelo nuevo solo se publica si, sobre los partidos guardados, aumenta el acierto **sin** aumentar los «automáticos deshechos» (`tools/ai-eval.js`).
