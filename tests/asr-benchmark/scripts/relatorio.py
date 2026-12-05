"""Compara cada transcrição com a referência humana e gera o relatório.

Saídas (em resultados/):
  relatorio.md          resumo por motor e por categoria
  detalhes.csv          uma linha por (motor, áudio), com todas as métricas
  diferencas/<motor>.md palavra por palavra: trocas, omitidas, inventadas (para revisão)
  revisao_sentido.csv   planilha para nota humana de mudança de sentido (0 = igual,
                        1 = mudança leve, 2 = sentido alterado). Notas já dadas são preservadas.
"""
import argparse
import csv
import json
import statistics
from collections import defaultdict
from pathlib import Path

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))  # acha os módulos vizinhos mesmo com python -I

import metricas
from medir import RAIZ, ler_corpus


def _fmt(v, casas=1, pct=False):
    if v is None:
        return "—"
    return f"{v * 100:.{casas}f}%" if pct else f"{v:.{casas}f}"


def carregar_resultados(pasta):
    por_motor = defaultdict(dict)
    for arq in sorted(pasta.glob("*/*.json")):
        try:
            dado = json.loads(arq.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            continue
        if "motor" in dado and "arquivo" in dado:
            por_motor[dado["motor"]][dado["arquivo"]] = dado
    return por_motor


def principal():
    p = argparse.ArgumentParser()
    p.add_argument("--corpus", type=Path, default=RAIZ / "corpus")
    p.add_argument("--resultados", type=Path, default=RAIZ / "resultados")
    p.add_argument("--sem-acentos", action="store_true", help="ignora acentos no WER (além do padrão)")
    p.add_argument("--numeros-equivalentes", action="store_true",
                   help='"seis" e "6" contam como a mesma palavra (só números de uma palavra)')
    a = p.parse_args()

    corpus = ler_corpus(a.corpus)
    categoria = {c["arquivo"]: (c.get("categoria") or "geral").strip() for c in corpus}
    lista_termos = metricas.carregar_termos(a.corpus / "termos.txt")
    resultados = carregar_resultados(a.resultados)
    if not resultados:
        raise SystemExit(f"Nenhum resultado em {a.resultados}. Rode scripts/medir.py antes.")

    linhas, faltam_ref = [], set()
    (a.resultados / "diferencas").mkdir(parents=True, exist_ok=True)
    for motor, itens in sorted(resultados.items()):
        relato = [f"# Diferenças — {motor}\n"]
        for item in corpus:
            arq = item["arquivo"]
            if arq not in itens:
                continue
            ref_path = a.corpus / "referencias" / (Path(arq).stem + ".txt")
            if not ref_path.exists():
                faltam_ref.add(arq)
                continue
            ref = ref_path.read_text(encoding="utf-8")
            hip = itens[arq]["texto"]
            c = metricas.comparar(ref, hip, manter_acentos=not a.sem_acentos, numeros=a.numeros_equivalentes)
            t = metricas.termos(ref, hip, lista_termos)
            res = itens[arq]
            linhas.append({
                "motor": motor, "arquivo": arq, "categoria": categoria.get(arq, "geral"),
                "palavras_ref": c["palavras_ref"], "wer": c["wer"], "substituicoes": c["substituicoes"],
                "omissoes": c["omissoes"], "insercoes": c["insercoes"],
                "termos_ref": t["termos_ref"], "termos_acertos": t["termos_acertos"],
                "termos_inventados": t["termos_inventados"],
                "duracao_audio_s": res.get("duracao_audio_s"), "rtf": res.get("rtf"),
                "parede_mediana_s": res.get("parede_mediana_s"), "carga_mediana_s": res.get("carga_mediana_s"),
                "transcricao_mediana_s": res.get("transcricao_mediana_s"),
                "ram_pico_mb": res.get("ram_pico_mb"), "cpu_nucleos_medio": res.get("cpu_nucleos_medio"),
                "gpu_mem_pico_mb": res.get("gpu_mem_pico_mb"), "gpu_uso_medio": res.get("gpu_uso_medio"),
                "instavel": res.get("textos_diferentes_entre_rodadas", False),
                "referencia": ref.strip(), "transcricao": hip,
            })
            relato.append(f"## {arq} ({categoria.get(arq, 'geral')}) — WER {_fmt(c['wer'], pct=True)}\n")
            relato.append(f"- **Referência:** {ref.strip() or '(silêncio)'}")
            relato.append(f"- **Transcrição:** {hip or '(vazio)'}")
            if c["trocas"]:
                relato.append("- Trocas: " + "; ".join(f"`{r}` → `{h}`" for r, h in c["trocas"]))
            if c["omitidas"]:
                relato.append("- Omitidas: " + ", ".join(f"`{w}`" for w in c["omitidas"]))
            if c["inseridas"]:
                relato.append("- **Inventadas:** " + ", ".join(f"`{w}`" for w in c["inseridas"]))
            if t["termos_faltando"]:
                relato.append("- Termos técnicos perdidos: " + ", ".join(t["termos_faltando"]))
            if t["termos_sobrando"]:
                relato.append("- Termos técnicos a mais: " + ", ".join(t["termos_sobrando"]))
            relato.append("")
        (a.resultados / "diferencas" / f"{motor}.md").write_text("\n".join(relato), encoding="utf-8")

    if not linhas:
        raise SystemExit("Há resultados, mas nenhuma referência correspondente em corpus/referencias/.")

    # ---- detalhes.csv
    campos = list(linhas[0].keys())
    with open(a.resultados / "detalhes.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=campos, delimiter=";")
        w.writeheader()
        w.writerows(linhas)

    # ---- revisao_sentido.csv (preserva notas existentes)
    rev_path = a.resultados / "revisao_sentido.csv"
    notas = {}
    if rev_path.exists():
        with open(rev_path, encoding="utf-8-sig", newline="") as f:
            for l in csv.DictReader(f, delimiter=";"):
                notas[(l["motor"], l["arquivo"])] = (l.get("nota_sentido", ""), l.get("comentario", ""))
    with open(rev_path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["motor", "arquivo", "referencia", "transcricao", "nota_sentido", "comentario"])
        for l in linhas:
            nota, coment = notas.get((l["motor"], l["arquivo"]), ("", ""))
            w.writerow([l["motor"], l["arquivo"], l["referencia"], l["transcricao"], nota, coment])

    # ---- agregados
    def agregar(grupo):
        com_fala = [l for l in grupo if l["palavras_ref"] > 0]
        silencio = [l for l in grupo if l["palavras_ref"] == 0]
        n = sum(l["palavras_ref"] for l in com_fala)
        termos_ref = sum(l["termos_ref"] for l in grupo)
        val = lambda k: [l[k] for l in grupo if l.get(k) is not None]
        nota = []
        for l in grupo:
            v = notas.get((l["motor"], l["arquivo"]), ("", ""))[0]
            if str(v).strip() in ("0", "1", "2"):
                nota.append(int(v))
        return {
            "audios": len(grupo),
            "wer": (sum(l["substituicoes"] + l["omissoes"] + l["insercoes"] for l in com_fala) / n) if n else None,
            "sub": sum(l["substituicoes"] for l in com_fala) / n if n else None,
            "omit": sum(l["omissoes"] for l in com_fala) / n if n else None,
            "ins": sum(l["insercoes"] for l in com_fala) / n if n else None,
            "alucinacao_silencio": sum(l["insercoes"] for l in silencio) if silencio else None,
            "termos": (sum(l["termos_acertos"] for l in grupo) / termos_ref) if termos_ref else None,
            "termos_inventados": sum(l["termos_inventados"] for l in grupo),
            "rtf": statistics.median(val("rtf")) if val("rtf") else None,
            "carga": statistics.median(val("carga_mediana_s")) if val("carga_mediana_s") else None,
            "ram": max(val("ram_pico_mb")) if val("ram_pico_mb") else None,
            "cpu": statistics.median(val("cpu_nucleos_medio")) if val("cpu_nucleos_medio") else None,
            "gpu": max(val("gpu_mem_pico_mb")) if val("gpu_mem_pico_mb") else None,
            "instaveis": sum(1 for l in grupo if l["instavel"]),
            "sentido": (sum(nota) / len(nota)) if nota else None,
            "sentido_n": len(nota),
        }

    por_motor = defaultdict(list)
    por_motor_cat = defaultdict(list)
    for l in linhas:
        por_motor[l["motor"]].append(l)
        por_motor_cat[(l["motor"], l["categoria"])].append(l)
    agregados = {m: agregar(g) for m, g in por_motor.items()}
    ordem = sorted(agregados, key=lambda m: (agregados[m]["wer"] is None, agregados[m]["wer"] or 0))

    md = ["# Comparação de motores de transcrição\n",
          "WER = (trocas + omissões + inserções) ÷ palavras da referência, após normalizar "
          "maiúsculas e pontuação. **Menor é melhor.** Fidelidade decide; velocidade só desempata.\n",
          ("Números por extenso e em algarismos contam como iguais (\"seis\" = \"6\").\n"
           if a.numeros_equivalentes else
           "Números por extenso e em algarismos contam como diferentes (\"seis\" ≠ \"6\").\n"),
          "## Fidelidade\n",
          "| Motor | Áudios | WER | Trocas | Omissões | Inserções | Alucinação em silêncio (palavras) | Termos técnicos certos | Termos inventados | Sentido (0–2, n) | Saída variou entre rodadas |",
          "|---|---|---|---|---|---|---|---|---|---|---|"]
    for m in ordem:
        g = agregados[m]
        md.append(f"| {m} | {g['audios']} | {_fmt(g['wer'], pct=True)} | {_fmt(g['sub'], pct=True)} | "
                  f"{_fmt(g['omit'], pct=True)} | {_fmt(g['ins'], pct=True)} | {_fmt(g['alucinacao_silencio'], 0)} | "
                  f"{_fmt(g['termos'], pct=True)} | {g['termos_inventados']} | "
                  f"{_fmt(g['sentido'], 2)} ({g['sentido_n']}) | {g['instaveis']} |")
    md += ["\n## Recursos\n",
           "RTF = tempo de transcrição ÷ duração do áudio (0,5 = metade do tempo do áudio). "
           "Carga = tempo para carregar o modelo (no produto, acontece uma vez). "
           "Memória = pico de memória comprometida do motor e de todos os processos filhos (Job Object do Windows). "
           "GPU = memória a mais na placa durante a execução (placa inteira; só NVIDIA).\n",
           "| Motor | RTF (mediana) | Carga do modelo (s) | Pico de memória (MB) | CPU (núcleos em média) | Pico de memória GPU (MB) |",
           "|---|---|---|---|---|---|"]
    for m in ordem:
        g = agregados[m]
        md.append(f"| {m} | {_fmt(g['rtf'], 2)} | {_fmt(g['carga'])} | {_fmt(g['ram'], 0)} | "
                  f"{_fmt(g['cpu'])} | {_fmt(g['gpu'], 0)} |")
    md += ["\n## WER por categoria\n"]
    categorias = sorted({l["categoria"] for l in linhas})
    md.append("| Motor | " + " | ".join(categorias) + " |")
    md.append("|---|" + "---|" * len(categorias))
    for m in ordem:
        cel = []
        for cat in categorias:
            g = por_motor_cat.get((m, cat))
            if not g:
                cel.append("—")
                continue
            ag = agregar(g)
            cel.append(_fmt(ag["wer"], pct=True) if ag["wer"] is not None
                       else f"{_fmt(ag['alucinacao_silencio'], 0)} pal. inventadas")
        md.append(f"| {m} | " + " | ".join(cel) + " |")
    if faltam_ref:
        md += ["\n> Sem referência (fora do cálculo): " + ", ".join(sorted(faltam_ref))]
    md += ["\nDetalhes palavra por palavra em `resultados/diferencas/`. "
           "Dê as notas de sentido em `resultados/revisao_sentido.csv` e rode o relatório de novo."]
    (a.resultados / "relatorio.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print("\n".join(md))


if __name__ == "__main__":
    principal()
