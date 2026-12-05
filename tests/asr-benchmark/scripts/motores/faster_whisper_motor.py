"""Adaptador do faster-whisper (CTranslate2) para a bancada.

Parâmetros pensados para fidelidade: idioma fixo, só transcrição (sem tradução),
temperatura 0 com fallback controlado, limites anti-alucinação e, opcionalmente, VAD.
Grava {saida}.txt (texto) e {saida}.segmentos.json (trechos com tempo, para analisar silêncio).
"""
import argparse
import json
import time

p = argparse.ArgumentParser()
p.add_argument("--wav", required=True)
p.add_argument("--saida", required=True)
p.add_argument("--modelo", default="large-v3")
p.add_argument("--device", default="cpu")           # cpu | cuda
p.add_argument("--compute", default="int8")         # int8 | int8_float16 | float16 | float32
p.add_argument("--beam", type=int, default=5)
p.add_argument("--vad", action="store_true")
p.add_argument("--com-contexto", action="store_true", help="condition_on_previous_text=True")
p.add_argument("--prompt", default=None, help="arquivo com glossário (initial_prompt)")
p.add_argument("--threads", type=int, default=0)
p.add_argument("--pasta-modelos", default=None)
a = p.parse_args()

import wave  # noqa: E402

import numpy as np  # noqa: E402
from faster_whisper import WhisperModel  # noqa: E402  (importa depois de validar os argumentos)

# A bancada já entrega WAV 16 kHz mono 16-bit: lê direto, sem passar pelo PyAV
# (faster-whisper 1.2.1 chama av.open(metadata_errors=...), que o PyAV 19 não aceita).
with wave.open(a.wav) as w:
    if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
        raise SystemExit("esperado WAV 16 kHz mono 16-bit")
    audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0

t0 = time.perf_counter()
modelo = WhisperModel(a.modelo, device=a.device, compute_type=a.compute,
                      cpu_threads=a.threads, download_root=a.pasta_modelos)
t1 = time.perf_counter()

prompt = open(a.prompt, encoding="utf-8").read().strip() if a.prompt else None
segmentos, info = modelo.transcribe(
    audio,
    language="pt",
    task="transcribe",
    beam_size=a.beam,
    temperature=[0.0, 0.2, 0.4, 0.6, 0.8, 1.0],
    compression_ratio_threshold=2.4,
    log_prob_threshold=-1.0,
    no_speech_threshold=0.6,
    condition_on_previous_text=a.com_contexto,
    initial_prompt=prompt,
    vad_filter=a.vad,
)
trechos = [{"inicio": s.start, "fim": s.end, "texto": s.text.strip(),
            "no_speech_prob": s.no_speech_prob, "avg_logprob": s.avg_logprob} for s in segmentos]
t2 = time.perf_counter()

with open(a.saida + ".txt", "w", encoding="utf-8") as f:
    f.write(" ".join(t["texto"] for t in trechos if t["texto"]))
with open(a.saida + ".segmentos.json", "w", encoding="utf-8") as f:
    json.dump(trechos, f, ensure_ascii=False, indent=1)
print("METRICAS " + json.dumps({"carga_s": t1 - t0, "transcricao_s": t2 - t1}))
