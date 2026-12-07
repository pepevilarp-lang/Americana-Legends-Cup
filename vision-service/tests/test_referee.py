"""Pruebas del árbitro con eventos estructurados (lógica de reglas; la detección se prueba con vídeo real aparte).
python3 -m pytest -q tests  (o python3 tests/test_referee.py)"""
import numpy as np
from tlcvision import referee as RF
from tlcvision.court import W_D, LEN, AL, W_S, NET

# cámara ficticia: metros → píxeles con perspectiva (y la inversa)
Hi = np.array([[60, 0, 180], [0, -15, 470], [0, 0.04, 1]], float); H = np.linalg.inv(Hi)
court = dict(H=H, Hi=Hi)
def px(x, y):
    v = Hi @ [x, y, 1]; return (v[0] / v[2], v[1] / v[2])

def cand(i, x, y, contact, side):
    p = px(x, y); return dict(i=i, x=p[0], y=p[1], g=(x, y), r=2.0, depth_flip=contact, x_flip=False)

def player(side, x, y, box_h=60):
    fx, fy = px(x, y); return dict(box=(fx - 15, fy - box_h, fx + 15, fy), feet=(fx, fy), g=(x, y), side=side, slot="solo", tid=1 if side == "near" else 2, conf=0.9)

def run(cands, plist, state=None, cov=60):
    courts = [court] * 400
    players = {0: plist}
    def players_at(k): return players[0]
    return RF.judge_rally(0, 59, cov, cands, courts, players_at, 30, False, state or {"serve_n": 1})

def test_bola_fuera_da_el_punto_al_otro():
    near, far = player("near", 6.0, -0.5), player("far", 5.0, 24.0)
    # golpe del de cerca, bote dentro lejos, golpe del de lejos, bote muy fuera en el lado cercano
    c1 = cand(5, 6.0, -0.3, True, "near"); c1.update(x=near["feet"][0], y=near["box"][1] + 30)
    c2 = cand(20, 4.0, 18.0, False, "far")
    c3 = cand(35, 5.0, 23.8, True, "far"); c3.update(x=far["feet"][0], y=far["box"][1] + 20)
    c4 = cand(50, -1.5, 4.0, False, "near")
    evs, _ = run([c1, c2, c3, c4], [near, far])
    types = [e["type"] for e in evs]
    assert "BALL_OUT" in types
    w = [e for e in evs if e["type"] in ("POINT_WINNER", "UNKNOWN") and e.get("side")]
    assert w and w[-1]["side"] == "near"         # botó fuera en el lado de cerca → punto para el de cerca

def test_sin_golpes_no_inventa():
    evs, _ = run([cand(20, 4.0, 18.0, False, "far")], [])
    assert evs[-1]["type"] == "UNKNOWN"

def test_poca_cobertura_no_da_punto_seguro():
    near, far = player("near", 6.0, -0.5), player("far", 5.0, 24.0)
    c1 = cand(5, 6.0, -0.3, True, "near"); c1.update(x=near["feet"][0], y=near["box"][1] + 30)
    c2 = cand(20, 4.0, 18.0, False, "far"); c4 = cand(50, -1.5, 4.0, False, "near")
    c3 = cand(35, 5.0, 23.8, True, "far"); c3.update(x=far["feet"][0], y=far["box"][1] + 20)
    evs, _ = run([c1, c2, c3, c4], [near, far], cov=10)
    assert not any(e["type"] == "POINT_WINNER" for e in evs)

def test_niveles():
    assert RF.level(0.9) == "alta" and RF.level(0.7) == "media" and RF.level(0.2) == "baja"

def test_let_no_implementado_se_declara():
    assert RF.LET_IMPLEMENTED is False

if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"): f(); print("✓", k)
