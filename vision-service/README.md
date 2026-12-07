# TLC Vision · servicio de visión (MVP)

Analiza un **vídeo real** de un partido y devuelve **eventos estructurados** que el motor de reglas de TLC (`ai-rules.js`) convierte en marcador. La visión no decide el marcador: propone eventos con su confianza y sus pruebas, y el motor aplica las reglas. Cuando no hay pruebas, sale `UNKNOWN`.

Partes del diseño vienen de [Tennis-Vision](https://github.com/HarshTomar1234/Tennis-Vision) (MIT):
- `tlcvision/third_party/rally_decode.py`, copiado sin cambios: gramática del peloteo resuelta con Viterbi.
- La idea del filtro de pista válida («las líneas están sobre pintura»).

Análisis completo: `../docs/TENNIS_VISION_ANALISIS.md`.

## Uso

```bash
pip install -r requirements.txt
python -m tlcvision analyze partido.mp4 --out salida/ [--yolo yolov8n.pt] [--doubles] [--calib calib.json] [--annotate]
# salida/events.jsonl · salida/summary.json · salida/evidence/*.jpg · salida/annotated.mp4
```

Servicio web (contenedor con GPU de pago por uso o cualquier servidor):

```bash
docker build -t tlc-vision . && docker run -p 8080:8080 -e TLC_VISION_KEY=… -v $PWD/models:/app/models tlc-vision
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

Lo que más falla, por orden:
1. **La bola en el campo contrario** (2–3 píxeles en estos vídeos). Hace falta un detector neuronal entrenado con nuestros vídeos (TrackNet propio) y más resolución.
2. **Cámara en mano**: el filtro de pista detecta los movimientos fuertes y deja de medir, pero la cámara tiene que ir fija.
3. Distinguir **golpe y bote** cerca del jugador, que es donde la bola cambia de dirección por las dos cosas.

## Pruebas

```bash
PYTHONPATH=. python3 tests/test_referee.py                     # reglas del árbitro
TLC_VIDEO=partido.mp4 PYTHONPATH=. python3 tests/test_real_video.py   # vídeo real: formato y «ningún ganador sin pruebas»
```

## Dataset y entrenamiento (cómo mejora)

Cada análisis deja, por evento, el **fotograma de prueba** (`evidence/`), la trayectoria, la confianza y el motivo. En TLC cada decisión queda registrada en el partido (`ai.log`): propuesta, confirmación o corrección. Así se forma el dataset:

1. **Etiquetas**: lo que los jugadores confirman o corrigen (quién ganó, falta sí/no).
2. **Imágenes**: los fotogramas de prueba más los vecinos; las posiciones de bola se corrigen a mano con una herramienta de etiquetado (por hacer, partiendo de `tools/label_shots.py` de Tennis-Vision).
3. **Entrenamiento fuera de producción**: TrackNet propio (pesos nuestros, sin la restricción de «solo investigación») y reajuste de los umbrales golpe/bote.
4. **Validación**: un modelo nuevo solo se publica si, sobre los partidos guardados, aumenta el acierto **sin** aumentar los «automáticos deshechos» (`tools/ai-eval.js`).
