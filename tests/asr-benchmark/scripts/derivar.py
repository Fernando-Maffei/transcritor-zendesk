"""Gera variações controladas dos áudios reais do corpus (o texto falado não muda).

  python scripts/derivar.py

Para cada áudio original (linhas do corpus.csv que não são derivadas):
  ruido-<nome>    ruído rosa somado com relação sinal/ruído de 10 dB (fala ainda clara, fundo forte)
  ruido5-<nome>   idem com 5 dB (bem difícil)
  pausas-<nome>   4 s de "silêncio" com ruído de ambiente baixo no começo e 6 s no fim
                  (comum em áudio de WhatsApp: a pessoa aperta e demora a falar / a soltar)
  rapida-<nome>   fala 30% mais rápida, sem mudar o tom (atempo)
E clipes sem fala (referência vazia) para medir alucinação:
  silencio-digital (10 s de zero absoluto), silencio-ambiente (12 s de ruído baixo de sala),
  silencio-ruido (12 s de ruído rosa forte).

A referência de cada variação é copiada da original. Variações não substituem áudios reais:
servem para isolar UM fator por vez. Rodar de novo não duplica nada.
"""
import csv
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from medir import RAIZ, ler_corpus  # noqa: E402

CORPUS = RAIZ / "corpus"
AUDIOS = CORPUS / "audios"
REFS = CORPUS / "referencias"
PREFIXOS = ("ruido-", "ruido5-", "pausas-", "rapida-", "silencio-")


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)


def volume_medio_db(arquivo):
    """Volume RMS médio em dBFS (volumedetect do ffmpeg)."""
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", str(arquivo), "-af", "volumedetect", "-f", "null", "-"],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", r.stderr)
    if not m:
        raise RuntimeError(f"não consegui medir o volume de {arquivo.name}")
    return float(m.group(1))


def duracao(arquivo):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(arquivo)],
                       capture_output=True, text=True)
    return float(r.stdout.strip())


def com_ruido(original, destino, snr_db, tmp):
    """Soma ruído rosa com a relação sinal/ruído pedida (medida, não chutada)."""
    fala = tmp / "fala.wav"
    ffmpeg("-i", str(original), "-ar", "16000", "-ac", "1", str(fala))
    ruido = tmp / "ruido.wav"
    ffmpeg("-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.5:seed=11", "-t", f"{duracao(fala):.3f}",
           "-ar", "16000", "-ac", "1", str(ruido))
    ganho = (volume_medio_db(fala) - snr_db) - volume_medio_db(ruido)
    ffmpeg("-i", str(fala), "-i", str(ruido), "-filter_complex",
           f"[1:a]volume={ganho:.2f}dB[r];[0:a][r]amix=inputs=2:duration=first:normalize=0",
           "-c:a", "libopus", "-b:a", "32k", str(destino))


def com_pausas(original, destino, tmp):
    """4 s de ambiente baixo + fala + 6 s de ambiente baixo (ambiente 35 dB abaixo da fala)."""
    fala = tmp / "fala.wav"
    ffmpeg("-i", str(original), "-ar", "16000", "-ac", "1", str(fala))
    trechos = {}
    for nome, segundos in (("antes", 4), ("depois", 6)):
        bruto = tmp / f"{nome}-bruto.wav"
        ffmpeg("-f", "lavfi", "-i", f"anoisesrc=color=brown:amplitude=0.5:seed={segundos}", "-t", str(segundos),
               "-ar", "16000", "-ac", "1", str(bruto))
        ganho = (volume_medio_db(fala) - 35) - volume_medio_db(bruto)
        trechos[nome] = tmp / f"{nome}.wav"
        ffmpeg("-i", str(bruto), "-af", f"volume={ganho:.2f}dB", str(trechos[nome]))
    ffmpeg("-i", str(trechos["antes"]), "-i", str(fala), "-i", str(trechos["depois"]),
           "-filter_complex", "[0:a][1:a][2:a]concat=n=3:v=0:a=1[s]", "-map", "[s]",
           "-c:a", "libopus", "-b:a", "32k", str(destino))


def mais_rapida(original, destino):
    ffmpeg("-i", str(original), "-af", "atempo=1.3", "-ar", "16000", "-ac", "1",
           "-c:a", "libopus", "-b:a", "32k", str(destino))


def principal():
    originais = [c for c in ler_corpus(CORPUS) if not c["arquivo"].startswith(PREFIXOS)]
    existentes = {c["arquivo"] for c in ler_corpus(CORPUS)}
    novas = []
    tmp = CORPUS / ".tmp-derivar"
    tmp.mkdir(exist_ok=True)
    try:
        for c in originais:
            orig = AUDIOS / c["arquivo"]
            ref = REFS / (orig.stem + ".txt")
            if not orig.exists() or not ref.exists():
                print(f"pulei {c['arquivo']} (falta o áudio ou a referência)")
                continue
            variacoes = [
                ("ruido-", "ruido", "ruído rosa, SNR 10 dB", lambda d: com_ruido(orig, d, 10, tmp)),
                ("ruido5-", "ruido", "ruído rosa, SNR 5 dB", lambda d: com_ruido(orig, d, 5, tmp)),
                ("pausas-", "pausas", "4 s antes e 6 s depois com ambiente baixo", lambda d: com_pausas(orig, d, tmp)),
                ("rapida-", "rapida", "30% mais rápida (atempo 1.3)", lambda d: mais_rapida(orig, d)),
            ]
            for prefixo, categoria, descricao, gerar in variacoes:
                nome = f"{prefixo}{orig.stem}.ogg"
                if nome in existentes:
                    continue
                gerar(AUDIOS / nome)
                shutil.copyfile(ref, REFS / (Path(nome).stem + ".txt"))
                novas.append([nome, categoria, f"derivado de {c['arquivo']}: {descricao}"])
                print("gerado", nome)

        silencios = [
            ("silencio-digital.ogg", ["-f", "lavfi", "-t", "10", "-i", "anullsrc=r=16000:cl=mono"], "10 s de zero absoluto"),
            ("silencio-ambiente.ogg", ["-f", "lavfi", "-t", "12", "-i", "anoisesrc=color=brown:amplitude=0.004:seed=9"],
             "12 s de ruído baixo de sala"),
            ("silencio-ruido.ogg", ["-f", "lavfi", "-t", "12", "-i", "anoisesrc=color=pink:amplitude=0.08:seed=13"],
             "12 s de ruído rosa forte"),
        ]
        for nome, entrada, descricao in silencios:
            if nome in existentes:
                continue
            ffmpeg(*entrada, "-ar", "16000", "-ac", "1", "-c:a", "libopus", "-b:a", "32k", str(AUDIOS / nome))
            (REFS / (Path(nome).stem + ".txt")).write_text("", encoding="utf-8")
            novas.append([nome, "silencio", f"sintético sem fala: {descricao}"])
            print("gerado", nome)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    if novas:
        texto = (CORPUS / "corpus.csv").read_text(encoding="utf-8-sig")
        with open(CORPUS / "corpus.csv", "a", encoding="utf-8", newline="") as f:
            if not texto.endswith("\n"):
                f.write("\n")
            csv.writer(f).writerows(novas)
    print(f"{len(novas)} áudio(s) novo(s) no corpus.csv")


if __name__ == "__main__":
    principal()
