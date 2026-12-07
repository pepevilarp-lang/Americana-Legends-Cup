# Entrenamiento de la IA de TLC

Aquí se organiza todo lo que sirve para entrenar los modelos de visión. **Ni los datos ni los pesos se suben a Git** (solo esta estructura y las fichas). El entrenamiento corre gratis en Kaggle; la app nunca entrena sola: un modelo nuevo solo se publica si mejora sobre partidos guardados (`tools/ai-eval.js`).

```
training/
  datasets/
    external/<nombre>/      datos públicos descargados (ignorado por Git) + SOURCE.md con URL, licencia y fecha
    own/<partido>/          nuestros partidos: frames/, labels.csv (bola x,y,visible), points.json (del marcador de la app)
  models/<modelo>/<versión>/ pesos (ignorado por Git) + MODEL_CARD.md: datos usados, métricas, licencia
  kaggle/                    cuadernos de entrenamiento
```

## Kaggle: qué hace falta y para qué

Kaggle solo hace falta para **la GPU gratis** (unas 30 h/semana): entrenar el detector de bola tarda horas y en un portátil sin GPU tarda días. No lo necesitamos para la app ni para cada partido.

1. Cuenta gratuita en kaggle.com con el teléfono verificado (sin ello no da GPU).
2. Subir nuestros datos como **dataset privado** (`training/datasets/own`).
3. Abrir el cuaderno de `training/kaggle/`, elegir GPU y darle a «Run». Sale el modelo.
4. Opcional, para subir datos desde el ordenador con la API: Kaggle → Settings → «Create New Token» descarga `kaggle.json`. Va en `~/.kaggle/kaggle.json` **de tu ordenador** (o como variables `KAGGLE_USERNAME` / `KAGGLE_KEY`). Dentro de Kaggle se usan sus «Secrets». **Nunca** en el repositorio, en Vercel ni en la app.

## Datasets públicos revisados (diciembre 2026)

| Dataset | Qué trae | Licencia / uso | ¿Lo usamos? |
|---|---|---|---|
| TrackNet (tenis), NYCU — nol.cs.nctu.edu.tw/ndo3je6av9 | ~20.800 frames de la final de la Universiada 2017 + ~16.000 de otros 9 vídeos; 1280×720, 30 fps; CSV con x, y y visibilidad de la bola | Sin licencia publicada ("Other") y son retransmisiones de TV con derechos | Solo para experimentar. **No** para un modelo que vayamos a distribuir |
| TrackNetV4 (ANU/Griffith, ICASSP 2025) — tracknetv4.github.io | Método (mapas de movimiento) + dataset multi-bola sacado de internet | Código y datos sin licencia comercial clara | Nos quedamos con la **idea** (diferencia entre frames); se programa nosotros |
| Roboflow Universe — "tennis ball detection" (varios) | Imágenes sueltas con caja de la bola, cientos a miles; YOLO/COCO | La mayoría **CC BY 4.0**: uso comercial permitido citando al autor | Sí, para preentrenar un detector de bola en imagen (revisar cada uno: hay muchos de baja calidad) |
| Roboflow — "tennis court keypoints" (varios) | ~300–1.400 imágenes con puntos de la pista | CC BY 4.0 en los revisados | Sí, para detectar la pista sola (sin tocar esquinas) |
| yastrebksv TennisCourtDetector | 8.841 imágenes con 14 puntos de pista | Repositorio sin licencia | No |
| Personas (COCO) | Ya viene dentro de YOLO | — | No hace falta: ya detecta jugadores |
| Botes, dentro/fuera, golpes | No hay un dataset público con licencia útil | — | **Los hacemos nosotros** con los partidos de la liga |

Conclusión: lo que más mejora TLC no está en internet. Son **10 partidos nuestros con cámara fija**, con el marcador puesto en la app (cada punto ya llega etiquetado) y la bola corregida a mano donde falle.
