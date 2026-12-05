"""Métricas de fidelidade da transcrição (sem dependências externas).

- normalizar(): prepara o texto para o WER (minúsculas, sem pontuação).
- alinhar(): alinhamento palavra a palavra (Levenshtein) com substituições,
  omissões (palavras do áudio que sumiram) e inserções (palavras inventadas).
- termos(): acerto de termos técnicos de uma lista (termos.txt).
"""
import re
import unicodedata

_PONTUACAO = re.compile(r"[^\w\s]", re.UNICODE)
_ESPACOS = re.compile(r"\s+")


# Números por extenso de UMA palavra -> algarismos ("seis" e "6" passam a ser a mesma palavra).
# Números compostos ("vinte e seis") não são convertidos.
NUMEROS = {
    "zero": "0", "um": "1", "uma": "1", "dois": "2", "duas": "2", "três": "3", "quatro": "4", "cinco": "5",
    "seis": "6", "sete": "7", "oito": "8", "nove": "9", "dez": "10", "onze": "11", "doze": "12",
    "treze": "13", "quatorze": "14", "catorze": "14", "quinze": "15", "dezesseis": "16", "dezessete": "17",
    "dezoito": "18", "dezenove": "19", "vinte": "20", "trinta": "30", "quarenta": "40", "cinquenta": "50",
    "sessenta": "60", "setenta": "70", "oitenta": "80", "noventa": "90", "cem": "100", "mil": "1000",
}


def normalizar(texto, manter_acentos=True, numeros=False):
    texto = unicodedata.normalize("NFC", texto or "").lower()
    # Hífen e apóstrofo viram espaço ("e-mail" -> "e mail"), igual na referência e na hipótese
    texto = texto.replace("-", " ").replace("'", " ").replace("’", " ")
    texto = _PONTUACAO.sub(" ", texto)
    if numeros:
        # "um"/"uma" ficam de fora: na maioria das vezes são artigo ("um print"), não número.
        texto = " ".join(NUMEROS.get(p, p) if p not in ("um", "uma") else p for p in texto.split())
    if not manter_acentos:
        texto = "".join(c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn")
    return _ESPACOS.sub(" ", texto).strip()


def palavras(texto, manter_acentos=True, numeros=False):
    t = normalizar(texto, manter_acentos, numeros)
    return t.split(" ") if t else []


def alinhar(ref, hip):
    """Devolve a lista de operações: ("ok"|"sub"|"omit"|"ins", palavra_ref, palavra_hip)."""
    n, m = len(ref), len(hip)
    # custo[i][j] = distância entre ref[:i] e hip[:j]
    custo = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        custo[i][0] = i
    for j in range(1, m + 1):
        custo[0][j] = j
    for i in range(1, n + 1):
        ri = ref[i - 1]
        linha, anterior = custo[i], custo[i - 1]
        for j in range(1, m + 1):
            if ri == hip[j - 1]:
                linha[j] = anterior[j - 1]
            else:
                linha[j] = 1 + min(anterior[j - 1], anterior[j], linha[j - 1])
    ops = []
    i, j = n, m
    while i > 0 or j > 0:
        if i > 0 and j > 0 and ref[i - 1] == hip[j - 1] and custo[i][j] == custo[i - 1][j - 1]:
            ops.append(("ok", ref[i - 1], hip[j - 1])); i -= 1; j -= 1
        elif i > 0 and j > 0 and custo[i][j] == custo[i - 1][j - 1] + 1:
            ops.append(("sub", ref[i - 1], hip[j - 1])); i -= 1; j -= 1
        elif i > 0 and custo[i][j] == custo[i - 1][j] + 1:
            ops.append(("omit", ref[i - 1], None)); i -= 1
        else:
            ops.append(("ins", None, hip[j - 1])); j -= 1
    ops.reverse()
    return ops


def comparar(referencia, hipotese, manter_acentos=True, numeros=False):
    ref = palavras(referencia, manter_acentos, numeros)
    hip = palavras(hipotese, manter_acentos, numeros)
    ops = alinhar(ref, hip)
    cont = {"ok": 0, "sub": 0, "omit": 0, "ins": 0}
    for op, _, _ in ops:
        cont[op] += 1
    n = len(ref)
    erros = cont["sub"] + cont["omit"] + cont["ins"]
    return {
        "palavras_ref": n,
        "palavras_hip": len(hip),
        "substituicoes": cont["sub"],
        "omissoes": cont["omit"],
        "insercoes": cont["ins"],
        "erros": erros,
        "wer": (erros / n) if n else None,
        "trocas": [(r, h) for op, r, h in ops if op == "sub"],
        "omitidas": [r for op, r, _ in ops if op == "omit"],
        "inseridas": [h for op, _, h in ops if op == "ins"],
    }


def carregar_termos(caminho):
    """Uma linha por termo. Variantes aceitas separadas por "|": AnyDesk|any desk"""
    termos = []
    try:
        with open(caminho, encoding="utf-8") as f:
            for linha in f:
                linha = linha.strip()
                if not linha or linha.startswith("#"):
                    continue
                variantes = [normalizar(v) for v in linha.split("|") if normalizar(v)]
                if variantes:
                    termos.append((linha.split("|")[0].strip(), variantes))
    except FileNotFoundError:
        pass
    return termos


def _contar(texto_norm, variantes):
    alvo = f" {texto_norm} "
    return sum(alvo.count(f" {v} ") for v in variantes)


def termos(referencia, hipotese, lista):
    """Para cada termo presente na referência: quantas vezes foi transcrito certo.
    Termos que aparecem na hipótese mais vezes que na referência contam como inventados."""
    ref, hip = normalizar(referencia), normalizar(hipotese)
    total = acertos = inventados = 0
    faltando, sobrando = [], []
    for nome, variantes in lista:
        n_ref, n_hip = _contar(ref, variantes), _contar(hip, variantes)
        total += n_ref
        acertos += min(n_ref, n_hip)
        if n_hip < n_ref:
            faltando.append(nome)
        if n_hip > n_ref:
            inventados += n_hip - n_ref
            sobrando.append(nome)
    return {"termos_ref": total, "termos_acertos": acertos, "termos_inventados": inventados,
            "termos_faltando": faltando, "termos_sobrando": sobrando}
