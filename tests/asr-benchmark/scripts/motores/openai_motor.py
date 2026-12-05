"""Adaptador da API de transcrição da OpenAI (só para referência de qualidade).

ATENÇÃO: envia o áudio para fora da máquina. Use apenas com áudios autorizados.
A chave vem da variável de ambiente OPENAI_API_KEY (defina você mesmo; nunca grave no projeto).
Sem dependências: usa urllib.
"""
import argparse
import json
import os
import sys
import time
import urllib.request
import uuid

p = argparse.ArgumentParser()
p.add_argument("--wav", required=True)
p.add_argument("--saida", required=True)
p.add_argument("--modelo", default="gpt-4o-transcribe")  # gpt-4o-mini-transcribe | whisper-1
p.add_argument("--prompt", default=None, help="arquivo com glossário")
a = p.parse_args()

chave = os.environ.get("OPENAI_API_KEY")
if not chave:
    sys.exit("Defina OPENAI_API_KEY no ambiente para usar este motor.")

campos = {"model": a.modelo, "language": "pt", "response_format": "text", "temperature": "0"}
if a.prompt:
    campos["prompt"] = open(a.prompt, encoding="utf-8").read().strip()

limite = uuid.uuid4().hex
corpo = bytearray()
for nome, valor in campos.items():
    corpo += f"--{limite}\r\nContent-Disposition: form-data; name=\"{nome}\"\r\n\r\n{valor}\r\n".encode()
with open(a.wav, "rb") as f:
    corpo += (f"--{limite}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\n"
              f"Content-Type: audio/wav\r\n\r\n").encode() + f.read() + b"\r\n"
corpo += f"--{limite}--\r\n".encode()

pedido = urllib.request.Request(
    "https://api.openai.com/v1/audio/transcriptions", data=bytes(corpo), method="POST",
    headers={"Authorization": f"Bearer {chave}", "Content-Type": f"multipart/form-data; boundary={limite}"})
t0 = time.perf_counter()
with urllib.request.urlopen(pedido, timeout=600) as r:
    texto = r.read().decode("utf-8").strip()
t1 = time.perf_counter()

with open(a.saida + ".txt", "w", encoding="utf-8") as f:
    f.write(texto)
print("METRICAS " + json.dumps({"carga_s": 0, "transcricao_s": t1 - t0}))
