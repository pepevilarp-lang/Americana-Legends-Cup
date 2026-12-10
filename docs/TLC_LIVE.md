# TLC LIVE — cómo funciona y qué cuesta

## Qué hay (diciembre 2026)
- **Retransmisión (desde el 10/12/2026)**: por **LiveKit Cloud, plan Build** (proyecto `live-legendscup`, Frankfurt; gratis, sin tarjeta y con **tope duro**: al agotar la cuota falla, nunca cobra). El móvil que graba sube el vídeo **una sola vez** (H.264 720p, hasta 1,2 Mbps, con capas simulcast; si el móvil no tiene H.264, VP8) y el servidor lo reparte. Cada espectador recibe la calidad que necesita su pantalla.
  - Tokens: `api/lk-token.js`. Comprueba que quien pide es jugador (lee `players/<uid>` con su propia sesión). Solo emite `LIVE_TEAM` (por defecto Pepe; variable de Vercel opcional `LIVE_TEAM`). El resto, solo mirar.
  - Tope de espectadores a la vez: `LK_MAX_VIEWERS` (por defecto 15). Variables obligatorias en Vercel (Sensitive): `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
  - `m.live.sfu`: `"pending"` (el emisor lo está preparando) · nombre de la sala (LiveKit) · `"off"` (móvil a móvil).
  - Robustez: el emisor reconecta solo (espera creciente, «esperando red» sin conexión, 8 intentos) y, si no puede, vuelve al directo móvil a móvil. Lo mismo si falta configuración o la cuota se agota. El espectador sigue al emisor en ambos sentidos.
  - Ahorro: el espectador que deja la app en segundo plano más de 60 s se desconecta y reanuda al volver (cada minuto conectado cuenta en la cuota).
  - Librería: `vendor/livekit-client.umd.js` (2.26.3, Apache-2.0), solo se descarga al emitir o mirar.
- **Respaldo (lo de antes)**: el móvil que graba envía el vídeo (640×360, ~0,75 Mbps) directamente a cada espectador por WebRTC. Hasta **6 espectadores** a la vez. Gasta TURN (Metered, 500 MB/mes) cuando alguien no conecta directo.
- **Señalización**: en el propio partido de Firestore (`m.live`). Solo lo leen los miembros de la liga, así que el directo está protegido igual que el resto de la app.
- **Marcador**: el compartido (`m.ai`), que puede llevar el móvil que graba, el rival desde el suyo o la IA.
- **Repeticiones**: el móvil que graba guarda los últimos 16 s (426×240, ~12 imágenes/s). Hace un clip por punto (el peloteo que vio la IA o, si no, desde el punto anterior; máximo 12 s). Los puntos de 8 s o más se repiten solos a cámara lenta. Los espectadores reciben la lista y piden las imágenes solo al verlas.
- **Match Center**: vídeo, marcador, espectadores, duración, pantalla completa, reconexión automática y pestañas Live / Estadísticas / Repeticiones / Información.
- **Estadísticas**: todas salen del marcador (medidas): saque, resto, bolas de break, racha, dominio punto a punto y puntos por set.

## Coste
0 €. Sin almacenamiento y sin GPU. Cuota LiveKit Build: la del panel (Settings → Project); se comparte entre todos los proyectos gratuitos y se reinicia cada mes. Cuentan emisor y espectadores: un partido de 90 min con 5 espectadores ≈ 540 minutos de participante. Consumo real: LiveKit → Usage.

## Límites (y cómo se quitan)
| Límite | Por qué | Solución |
|---|---|---|
| Espectadores a la vez | Cuota gratuita de LiveKit | `LK_MAX_VIEWERS` (por defecto 15). Más gente = menos partidos gratis al mes |
| En algunas redes móviles no conecta | Algunos operadores no dejan conectar directo | Opción sin coste posible: Open Relay de Metered (20 GB/mes, sin tarjeta; al acabarse deja de funcionar, no cobra): `METERED_DOMAIN` + `METERED_API_KEY` en Vercel. Alternativa: TURN de Cloudflare (`CF_TURN_KEY_ID` + `CF_TURN_API_TOKEN`). `/api/ice` usa el que esté. Sin ninguno: funciona si el móvil que graba está en wifi |
| Las repeticiones desaparecen al acabar la emisión | No se guardan en ningún servidor | Vercel Blob privado (1 GB gratis en Hobby): unos 500–800 clips |
| No se graba el partido entero | 90 min ≈ 0,5–0,7 GB: no cabe gratis | Guardarlo en el móvil que graba o en un almacenamiento de pago |
| Winners, errores, golpes por punto, mapas de calor | La visión aún no es fiable | Cámara fija + detector entrenado (ver `training/`) |

## TLC Camera (MVP)
- «Retransmitir» abre **TLC Camera**: vista previa al momento, comprobaciones automáticas (cámara, horizontal, quieto, pista visible, luz, conexión) y **START LIVE MATCH**. Avisan, no bloquean. Se miden con una imagen de 64×36 cada 0,6 s.
- Durante el partido, barra mínima: LIVE · tiempo · espectadores · red · marcador/IA · aviso si la pantalla puede apagarse.
- Si iOS para la cámara (llamada, Siri, salir de la app): aviso «Reanudar cámara»; la imagen nueva sustituye a la vieja en cada espectador (`replaceTrack`) sin reconectar.
- Fuera del MVP (ver `ARQUITECTURA_TLC_CAMERA.md` en el proyecto): grabación y buffer, servidor de vídeo, IA en servidor, app nativa.

## Quién puede retransmitir
- **Equipo del directo: **solo quien esté en `LIVE_TEAM`** (ser organizador no basta) de `config.js`** (ahora: solo Pepe). Pueden «📡 Retransmitir» y usar el «🤖 Marcador IA». Antes de empezar, quien emite pone el marcador al día (sets, juegos y puntos); solo toca el marcador en directo, nunca el resultado guardado. El mapa de calor, si el partido se retransmitió con seguimiento, lo ve todo el mundo. No da otros poderes de organizador. Abrir la cámara sin permiso se rechaza. Ver el directo, el aviso y el árbitro siguen siendo para todos.
