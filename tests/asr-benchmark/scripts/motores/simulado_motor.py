"""Motor falso, só para testar a bancada sem baixar modelos.

Lê a referência do áudio e devolve uma versão com erros conhecidos:
troca uma palavra, apaga outra e inventa uma terceira. Em áudio de silêncio, inventa uma frase.
"""
import argparse
import json
import time
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("--wav", required=True)
p.add_argument("--saida", required=True)
p.add_argument("--referencias", required=True)
a = p.parse_args()

ref = Path(a.referencias) / (Path(a.wav).stem + ".txt")
palavras = ref.read_text(encoding="utf-8").split() if ref.exists() else []
if not palavras:
    texto = "Obrigado por assistir."            # alucinação típica em silêncio
else:
    if len(palavras) > 2:
        palavras[1] = "TROCADA"                  # 1 substituição
        del palavras[2]                          # 1 omissão
    palavras.append("inventada")                 # 1 inserção
    texto = " ".join(palavras)
time.sleep(0.2)
Path(a.saida + ".txt").write_text(texto, encoding="utf-8")
print("METRICAS " + json.dumps({"carga_s": 0.05, "transcricao_s": 0.15}))
