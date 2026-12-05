"""Traz os resultados do kit (rodado em outra máquina) para a bancada.

  python scripts/importar_maquina.py <resultados.zip ou pasta resultados> --rotulo empresa

Cada motor "maquina-<nome>" vira "<rotulo>-<nome>" em resultados/, e o maquina.json vai para
resultados/maquinas/<rotulo>.json. Depois é só rodar scripts/relatorio.py.

Atenção à memória: no kit ela é o pico de memória EM USO (working set) do whisper-cli; na bancada
principal (medir.py) é o pico de memória comprometida da árvore de processos. Compare kit com kit.
"""
import argparse
import json
import re
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from medir import RAIZ  # noqa: E402


def principal():
    p = argparse.ArgumentParser()
    p.add_argument("origem", type=Path, help="resultados.zip ou a pasta resultados do kit")
    p.add_argument("--rotulo", required=True, help="nome curto da máquina, ex.: empresa, notebook-ana")
    p.add_argument("--resultados", type=Path, default=RAIZ / "resultados")
    a = p.parse_args()
    if not re.fullmatch(r"[a-z0-9-]{1,30}", a.rotulo):
        sys.exit("rótulo: só letras minúsculas, números e hífen")

    with tempfile.TemporaryDirectory() as tmp:
        pasta = a.origem
        if a.origem.suffix.lower() == ".zip":
            with zipfile.ZipFile(a.origem) as z:
                for nome in z.namelist():  # o Compress-Archive pode gravar "\" nos nomes
                    destino = Path(tmp) / nome.replace("\\", "/")
                    if ".." in destino.parts:
                        sys.exit(f"caminho suspeito no zip: {nome}")
                    if nome.endswith(("/", "\\")):
                        continue
                    destino.parent.mkdir(parents=True, exist_ok=True)
                    destino.write_bytes(z.read(nome))
            achados = list(Path(tmp).rglob("maquina.json"))
            if not achados:
                sys.exit("não achei maquina.json no zip")
            pasta = achados[0].parent

        maquina = json.loads((pasta / "maquina.json").read_text(encoding="utf-8-sig"))
        (a.resultados / "maquinas").mkdir(parents=True, exist_ok=True)
        (a.resultados / "maquinas" / f"{a.rotulo}.json").write_text(
            json.dumps(maquina, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Máquina: {maquina.get('cpu')} | {maquina.get('nucleos')} núcleos | {maquina.get('ram_gb')} GB")

        for pasta_motor in sorted(d for d in pasta.iterdir() if d.is_dir() and d.name.startswith("maquina-")):
            novo = f"{a.rotulo}-{pasta_motor.name[len('maquina-'):]}"
            destino = a.resultados / novo
            if destino.exists():
                shutil.rmtree(destino)
            destino.mkdir(parents=True)
            n = 0
            for f in pasta_motor.glob("*.json"):
                dado = json.loads(f.read_text(encoding="utf-8-sig"))
                dado["motor"] = novo
                dado["maquina"] = a.rotulo
                (destino / f.name).write_text(json.dumps(dado, ensure_ascii=False, indent=2), encoding="utf-8")
                n += 1
            for f in pasta_motor.glob("*.erro.txt"):
                shutil.copy2(f, destino / f.name)
            print(f"  {novo}: {n} resultado(s)")


if __name__ == "__main__":
    principal()
