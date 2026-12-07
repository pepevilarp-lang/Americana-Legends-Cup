"""Individuales: un jugador por lado aunque la cámara vea a más gente."""
from tlcvision.players import PlayerTracker
from tlcvision.court import AL, W_S, LEN

def det(x, y, conf=0.8):
    return dict(box=(0, 0, 10, 40), feet=(x * 10, y * 10), g=(x, y), conf=conf)

def test_se_queda_el_jugador_dentro_y_seguido():
    pt = PlayerTracker(doubles=False)
    for i in range(0, 40, 4): pt.update(i, [det(AL + 4, LEN - 1), det(AL + 2, 2)])          # los dos jugadores, seguidos
    dets = pt.update(40, [det(AL + 4, LEN - 1), det(AL + 2, 2), det(AL + W_S + 2.5, LEN - 3, 0.95)])   # alguien en la pista de al lado
    near, far, warn = pt.roster(dets)
    assert len(near) == 1 and len(far) == 1
    assert abs(far[0]["g"][0] - (AL + 4)) < 1e-6, "se ha quedado con la persona equivocada"
    assert sum(bool(d.get("extra")) for d in dets) == 1 and any("más de una persona" in w for w in warn)

def test_dobles_no_filtra():
    pt = PlayerTracker(doubles=True)
    dets = pt.update(0, [det(AL, LEN - 1), det(AL + W_S, LEN - 1), det(AL, 1), det(AL + W_S, 1)])
    near, far, warn = pt.roster(dets)
    assert len(near) == 2 and len(far) == 2 and not warn

if __name__ == "__main__":
    test_se_queda_el_jugador_dentro_y_seguido(); test_dobles_no_filtra(); print("✓ jugadores")
