"""Reglas de postura con los rasgos medidos en los clips reales v3/v4 (etiquetados a ojo)."""
from tlcvision.pose import logit

def f(d, v, a=0.5): return dict(d_box=0.1, d_wrist=d, wrist_speed=v, ball_above_ankle=a)

def test_sin_datos_no_cambia(): assert logit(None) == 0
def test_golpe_real_sube():
    assert logit(f(0.28, 0.112)) > 0      # v3 f137, derecha
    assert logit(f(0.47, 0.155)) > 0      # v3 f226
    assert logit(f(0.31, 0.111)) > 0      # v4 f95
def test_botar_antes_del_saque_baja(): assert logit(f(0.02, 0.026)) < 0     # v3 f18
def test_bola_a_ras_de_suelo_lejos_de_munecas_baja(): assert logit(f(0.6, 0.02, a=0.05)) < 0
def test_cerca_sin_velocidad_no_suma(): assert logit(f(0.13, 0.089)) == 0   # v3 f394: no es un golpe

if __name__ == "__main__":
    for k, g in list(globals().items()):
        if k.startswith("test_"): g(); print("✓", k)
