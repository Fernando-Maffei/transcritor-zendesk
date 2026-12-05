"""Importa o .json da bancada do navegador para resultados/<motor>/.

  python scripts/importar_navegador.py C:\\Users\\...\\Downloads\\navegador-atual-....json

(O servidor_navegador.py usa a mesma função para salvar direto, sem baixar arquivo.)
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # acha os módulos vizinhos mesmo com python -I

from medir import RAIZ  # noqa: E402

NOME_VALIDO = re.compile(r"^[A-Za-z0-9._-]{1,120}$")


def salvar(dado, resultados=RAIZ / "resultados"):
    motor = str(dado.get("motor", ""))
    if not NOME_VALIDO.match(motor):
        raise ValueError(f"nome de motor inválido: {motor!r}")
    pasta = resultados / motor
    pasta.mkdir(parents=True, exist_ok=True)
    n = 0
    for r in dado.get("resultados", []):
        nome = Path(str(r["arquivo"])).name  # só o nome: nada de caminhos vindos da página
        duracao = float(r["duracao_audio_s"])
        tempo = float(r["transcricao_s"])
        (pasta / (Path(nome).stem + ".json")).write_text(json.dumps({
            "motor": motor, "arquivo": nome, "texto": str(r["texto"]),
            "duracao_audio_s": round(duracao, 2), "repeticoes": 1,
            "carga_mediana_s": dado.get("carga_s"), "transcricao_mediana_s": tempo,
            "rtf": tempo / duracao if duracao else None,
            "ram_pico_mb": None, "config": dado.get("config"), "navegador": dado.get("navegador"),
            "data": dado.get("data"),
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        n += 1
    return pasta, n


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    for caminho in sys.argv[1:]:
        pasta, n = salvar(json.loads(Path(caminho).read_text(encoding="utf-8")))
        print(f"{n} resultado(s) importado(s) em {pasta}")
