"""Monta o kit portátil da bancada para rodar em outra máquina (ex.: a de um atendente).

  python scripts/montar_kit.py

Gera kit-maquina/ (fora do git: tem áudios de clientes) com:
  whisper.cpp/   whisper-cli.exe + DLLs (CPU)
  modelos/       large-v3-turbo q8_0, small q8_0 e o VAD Silero
  audios/        os áudios REAIS do corpus já em WAV 16 kHz (sem variações sintéticas) + lista.csv
  rodar.bat, rodar.ps1, LEIA-ME.txt   (de kit/)

Na outra máquina: copiar para C:\\bancada, rodar.bat, devolver o resultados.zip.
De volta aqui: python scripts/importar_maquina.py <resultados.zip>
"""
import csv
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from medir import RAIZ, ler_corpus, preparar_wav  # noqa: E402

DESTINO = RAIZ / "kit-maquina"
PREFIXOS_SINTETICOS = ("ruido-", "ruido5-", "pausas-", "rapida-", "silencio-")
MODELOS = ["ggml-large-v3-turbo-q8_0.bin", "ggml-small-q8_0.bin", "ggml-silero-v6.2.0.bin"]


def principal():
    if DESTINO.exists():
        shutil.rmtree(DESTINO)
    (DESTINO / "whisper.cpp").mkdir(parents=True)
    (DESTINO / "modelos").mkdir()
    (DESTINO / "audios").mkdir()

    origem_cli = RAIZ / "ferramentas" / "whisper.cpp"
    for f in [origem_cli / "whisper-cli.exe", *origem_cli.glob("*.dll")]:
        shutil.copy2(f, DESTINO / "whisper.cpp")
    for m in MODELOS:
        shutil.copy2(RAIZ / "modelos" / m, DESTINO / "modelos")

    reais = [c for c in ler_corpus(RAIZ / "corpus") if not c["arquivo"].startswith(PREFIXOS_SINTETICOS)]
    with open(DESTINO / "audios" / "lista.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["arquivo", "wav"])
        for c in reais:
            wav, _ = preparar_wav(RAIZ / "corpus" / "audios" / c["arquivo"], RAIZ / "corpus" / ".cache-wav")
            shutil.copy2(wav, DESTINO / "audios" / wav.name)
            w.writerow([c["arquivo"], wav.name])

    for f in ("rodar.bat", "rodar.ps1", "LEIA-ME.txt"):
        shutil.copy2(RAIZ / "kit" / f, DESTINO / f)

    tamanho = sum(p.stat().st_size for p in DESTINO.rglob("*") if p.is_file()) / 1e6
    print(f"Kit em {DESTINO}")
    print(f"{len(reais)} áudios reais, {len(MODELOS)} modelos, {tamanho:.0f} MB no total")


if __name__ == "__main__":
    principal()
