"""Lista só os trechos em que dois motores discordam, para conferir ouvindo (desempate justo).

  python scripts/conferir_finalistas.py [--a MOTOR] [--b MOTOR] [--audios nome1 nome2 ...]

Gera resultados/conferencia-finalistas.md: para cada áudio, os pontos de discordância
com 3 palavras de contexto. Para cada ponto, ouça e anote qual versão foi falada
(A, B ou outra). Depois corrija corpus/referencias/<nome>.txt conforme o que ouviu.
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import metricas  # noqa: E402
from medir import RAIZ, ler_corpus  # noqa: E402


def texto(resultados, motor, arquivo):
    caminho = resultados / motor / (Path(arquivo).stem + ".json")
    return " ".join(json.loads(caminho.read_text(encoding="utf-8"))["texto"].split())


def pontos(a, b):
    """Trechos contíguos em que A e B diferem, com contexto (palavras normalizadas)."""
    ops = metricas.alinhar(metricas.palavras(a, numeros=True), metricas.palavras(b, numeros=True))
    palavra = lambda o: o[1] if o[1] is not None else o[2]
    blocos, i = [], 0
    while i < len(ops):
        if ops[i][0] == "ok":
            i += 1
            continue
        j = i
        while j < len(ops) and ops[j][0] != "ok":
            j += 1
        blocos.append((
            " ".join(palavra(o) for o in ops[max(0, i - 3):i]),
            " ".join(o[1] for o in ops[i:j] if o[1]) or "(nada)",
            " ".join(o[2] for o in ops[i:j] if o[2]) or "(nada)",
            " ".join(palavra(o) for o in ops[j:j + 3]),
        ))
        i = j
    return blocos


def principal():
    p = argparse.ArgumentParser()
    p.add_argument("--a", default="whispercpp-large-v3-turbo-q8_0-cpu-vad")
    p.add_argument("--b", default="faster-whisper-large-v3-int8-cpu-vad")
    p.add_argument("--audios", nargs="*", help="padrão: áudios reais (sem prefixo de variação)")
    p.add_argument("--resultados", type=Path, default=RAIZ / "resultados")
    a = p.parse_args()

    prefixos = ("ruido-", "ruido5-", "pausas-", "rapida-", "silencio-")
    audios = a.audios or [c["arquivo"] for c in ler_corpus(RAIZ / "corpus") if not c["arquivo"].startswith(prefixos)]
    md = [f"# Conferência dos finalistas\n",
          f"**A** = `{a.a}`  ·  **B** = `{a.b}`\n",
          "Para cada ponto, ouça o trecho e marque o que foi falado: **A**, **B** ou outra coisa "
          "(escreva). Pontuação e maiúsculas não importam.\n"]
    total = 0
    for arquivo in audios:
        try:
            blocos = pontos(texto(a.resultados, a.a, arquivo), texto(a.resultados, a.b, arquivo))
        except FileNotFoundError:
            continue
        total += len(blocos)
        md.append(f"## {arquivo} — {len(blocos)} ponto(s)\n")
        if not blocos:
            md.append("Os dois concordam em tudo.\n")
            continue
        md.append("| # | Contexto antes | **A** | **B** | Contexto depois | Falado |\n|---|---|---|---|---|---|")
        for k, (antes, va, vb, depois) in enumerate(blocos, 1):
            md.append(f"| {k} | …{antes} | **{va}** | **{vb}** | {depois}… | |")
        md.append("")
    md.insert(3, f"**Total: {total} ponto(s) para conferir.**\n")
    destino = a.resultados / "conferencia-finalistas.md"
    destino.write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"{total} ponto(s) em {destino}")


if __name__ == "__main__":
    principal()
