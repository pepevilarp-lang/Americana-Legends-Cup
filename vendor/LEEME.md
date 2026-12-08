# vendor/

- `vosk.js` — [vosk-browser 0.0.8](https://www.npmjs.com/package/vosk-browser) (Apache-2.0), reconocimiento de voz sin conexión (Kaldi en WebAssembly). Se carga solo al activar el Marcador IA.
- Modelos de voz en `/models/` (de alphacephei.com/vosk/models, Apache-2.0): `vosk-model-small-es.tar.gz` (vosk-model-small-es-0.42) y `vosk-model-small-ca.tar.gz` (vosk-model-small-ca-0.4). Se descargan solo al activar el Marcador IA (~83 MB la primera vez, luego en caché). Sin ellos la app sigue funcionando: solo no entiende lo que se canta (los golpes por sonido sí).
