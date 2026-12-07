"""Reconocimiento de cámara fija. Fotogramas reales de los clips de Pepe (grabados a mano).
Caso positivo: el mismo plano con ruido y una 'persona' encima (lo que cambia con cámara fija).
Caso negativo: otros clips movidos → no debe reconocer ninguna cámara."""
import os, tempfile, numpy as np, cv2
from tlcvision import cameras as K

V = os.path.join(os.environ.get("TLC_VIDEOS", "videos"), "{}.mov")   # carpeta con los clips de prueba

def test_mismo_plano_se_reconoce_y_otro_no():
    if not os.path.exists(V.format("v3")): print("sin vídeos, se omite"); return
    base = K.sample(V.format("v3"), 3)[1]
    reg = os.path.join(tempfile.mkdtemp(), "cams.json")
    K.register(reg, "pista1", [base] * 3, {"ok": 1})
    rng = np.random.default_rng(0); later = []
    for j in range(5):
        f = np.clip(base.astype(np.int16) + rng.normal(0, 6, base.shape), 0, 255).astype(np.uint8)
        cv2.rectangle(f, (200 + 60 * j, 300), (260 + 60 * j, 470), (240, 240, 240), -1)   # alguien que pasa
        later.append(f)
    name, calib, _ = K.identify(reg, later)
    assert name == "pista1" and calib == {"ok": 1}
    for v in ("v1", "v5"):
        assert K.identify(reg, K.sample(V.format(v)))[0] is None, v

if __name__ == "__main__":
    test_mismo_plano_se_reconoce_y_otro_no(); print("✓ cámaras")
