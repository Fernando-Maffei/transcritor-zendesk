"""Ajuda a escrever as referências: junta o que cada motor transcreveu e marca onde discordam.

  python scripts/rascunho.py [--base faster-whisper-large-v3-int8-cpu-vad]

Para cada áudio do corpus SEM referência:
  - corpus/referencias-rascunho/<nome>.txt  texto do motor-base, para você CORRIGIR OUVINDO o áudio
    e depois mover para corpus/referencias/ (só o que estiver lá entra no WER);
  - resultados/revisao-referencias.md      todas as versões lado a lado + os trechos em disputa.

Atenção: o rascunho é só ponto de partida. A referência final tem que ser o que você ouviu;
se ficar igual ao motor-base sem revisão, a comparação passa a favorecer esse motor.
"""
import argparse
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import metricas  # noqa: E402
from medir import RAIZ, ler_corpus  # noqa: E402
from relatorio import carregar_resultados  # noqa: E402


def principal():
    p = argparse.ArgumentParser()
    p.add_argument("--base", default="faster-whisper-large-v3-int8-cpu-vad")
    p.add_argument("--corpus", type=Path, default=RAIZ / "corpus")
    p.add_argument("--resultados", type=Path, default=RAIZ / "resultados")
    a = p.parse_args()

    corpus = ler_corpus(a.corpus)
    resultados = carregar_resultados(a.resultados)
    por_audio = defaultdict(dict)
    for motor, itens in resultados.items():
        for arq, dado in itens.items():
            por_audio[arq][motor] = " ".join(dado["texto"].split())

    pasta_rascunho = a.corpus / "referencias-rascunho"
    pasta_rascunho.mkdir(exist_ok=True)
    md = ["# Revisão das referências\n",
          "Para cada áudio: ouça, compare as versões e escreva em `corpus/referencias/<nome>.txt` "
          "exatamente o que foi falado (com hesitações, sem corrigir a fala).\n",
          "**Trechos em disputa** = onde algum motor escreveu diferente do rascunho. Ouça esses com atenção.\n"]
    feitos = 0
    for item in corpus:
        arq = item["arquivo"]
        if (a.corpus / "referencias" / (Path(arq).stem + ".txt")).exists():
            continue
        versoes = por_audio.get(arq)
        if not versoes:
            continue
        base_motor = a.base if a.base in versoes else sorted(versoes)[0]
        base = versoes[base_motor]
        (pasta_rascunho / (Path(arq).stem + ".txt")).write_text(base + "\n", encoding="utf-8")
        feitos += 1

        disputas = defaultdict(set)  # trecho do rascunho -> versões alternativas
        for motor, texto in versoes.items():
            if motor == base_motor:
                continue
            c = metricas.comparar(base, texto)
            for r, h in c["trocas"]:
                disputas[r].add(h)
            for r in c["omitidas"]:
                disputas[r].add("(omitiu)")
            for h in c["inseridas"]:
                disputas["(nada)"].add(h)

        md.append(f"## {arq} — {item.get('descricao', '')}\n")
        md.append(f"**Rascunho ({base_motor}):** {base}\n")
        if disputas:
            md.append("**Trechos em disputa:** " + "; ".join(
                f"`{r}` × " + "/".join(f"`{h}`" for h in sorted(alts)) for r, alts in disputas.items()) + "\n")
        else:
            md.append("**Todos os motores concordam** (ainda assim, confira ouvindo).\n")
        md.append("| Motor | Transcrição |\n|---|---|")
        for motor in sorted(versoes):
            md.append(f"| {motor} | {versoes[motor]} |")
        md.append("")

    a.resultados.mkdir(exist_ok=True)
    (a.resultados / "revisao-referencias.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"{feitos} rascunho(s) em {pasta_rascunho}")
    print(f"Folha de revisão: {a.resultados / 'revisao-referencias.md'}")


if __name__ == "__main__":
    principal()
