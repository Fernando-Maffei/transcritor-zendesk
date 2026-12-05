"""Roda cada motor de transcrição sobre os mesmos áudios e mede tempo, RAM, CPU e GPU.

Uso:
  python scripts/medir.py                       # todos os motores "ativo": true
  python scripts/medir.py --motores whispercpp-large-v3-q8_0 --repeticoes 3
  python scripts/medir.py --refazer             # ignora resultados já gravados

Cada motor é um comando (configs/motores.json) rodado como processo separado, então
a medição é a mesma para todos: tempo de parede, pico de memória (working set) do
processo, tempo de CPU e, havendo NVIDIA, memória e uso da GPU (da placa inteira).
O motor grava o texto em {saida}.txt e pode imprimir uma linha
"METRICAS {json}" com carga_s / transcricao_s (separa carregar o modelo de transcrever).
"""
import argparse
import csv
import ctypes
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import threading
import time
import wave
from datetime import datetime
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent

# Saída redirecionada (Git Bash, arquivo de log, NUL): força UTF-8 para os acentos não virarem "�"
# e para símbolos como "≠" não derrubarem o script. (No Windows, NUL diz que é terminal, por isso
# a decisão é pela codificação, não por isatty.) Linha a linha, para dar para acompanhar o progresso.
if (getattr(sys.stdout, "encoding", "") or "").lower().replace("-", "") != "utf8":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
    except (AttributeError, ValueError):
        pass


# ---------------- Medição do processo (Windows) ----------------

# O motor pode abrir processos filhos (ex.: o python.exe do .venv é só um lançador que abre o
# Python de verdade). Por isso a medição é da ÁRVORE inteira, com um Job Object do Windows:
# soma a CPU de todos e dá o pico de memória comprometida (privada) do conjunto.

class _Contabilidade(ctypes.Structure):  # JOBOBJECT_BASIC_ACCOUNTING_INFORMATION
    _fields_ = [("TotalUserTime", ctypes.c_int64), ("TotalKernelTime", ctypes.c_int64),
                ("ThisPeriodTotalUserTime", ctypes.c_int64), ("ThisPeriodTotalKernelTime", ctypes.c_int64),
                ("TotalPageFaultCount", ctypes.c_uint32), ("TotalProcesses", ctypes.c_uint32),
                ("ActiveProcesses", ctypes.c_uint32), ("TotalTerminatedProcesses", ctypes.c_uint32)]


class _LimiteBasico(ctypes.Structure):  # JOBOBJECT_BASIC_LIMIT_INFORMATION
    _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", ctypes.c_uint32), ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", ctypes.c_uint32),
                ("Affinity", ctypes.c_size_t), ("PriorityClass", ctypes.c_uint32),
                ("SchedulingClass", ctypes.c_uint32)]


class _ContadoresIo(ctypes.Structure):
    _fields_ = [(n, ctypes.c_uint64) for n in ("ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                                                 "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]


class _LimiteEstendido(ctypes.Structure):  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    _fields_ = [("BasicLimitInformation", _LimiteBasico), ("IoInfo", _ContadoresIo),
                ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]


class GrupoDeProcessos:
    """Job Object com o motor e todos os filhos. Ao fechar, encerra o que sobrar (KILL_ON_JOB_CLOSE)."""

    def __init__(self):
        self.job = None
        if os.name != "nt":
            return
        k = ctypes.windll.kernel32
        k.CreateJobObjectW.restype = ctypes.c_void_p
        self.job = k.CreateJobObjectW(None, None)
        info = _LimiteEstendido()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        k.SetInformationJobObject(ctypes.c_void_p(self.job), 9, ctypes.byref(info), ctypes.sizeof(info))

    def iniciar(self, comando, **opcoes):
        if not self.job:
            return subprocess.Popen(comando, **opcoes)
        # Nasce suspenso, entra no grupo e só então roda: nenhum filho escapa da medição
        proc = subprocess.Popen(comando, creationflags=0x4, **opcoes)  # CREATE_SUSPENDED
        alca = ctypes.c_void_p(int(proc._handle))
        ctypes.windll.kernel32.AssignProcessToJobObject(ctypes.c_void_p(self.job), alca)
        ctypes.windll.ntdll.NtResumeProcess(alca)
        return proc

    def medidas(self):
        """(pico de memória em MB, segundos de CPU somados) de toda a árvore."""
        if not self.job:
            return None, None
        k, job = ctypes.windll.kernel32, ctypes.c_void_p(self.job)
        conta, limite = _Contabilidade(), _LimiteEstendido()
        cpu = ram = None
        if k.QueryInformationJobObject(job, 1, ctypes.byref(conta), ctypes.sizeof(conta), None):
            cpu = (conta.TotalUserTime + conta.TotalKernelTime) / 1e7
        if k.QueryInformationJobObject(job, 9, ctypes.byref(limite), ctypes.sizeof(limite), None):
            ram = limite.PeakJobMemoryUsed / 1024 / 1024
        return ram, cpu

    def fechar(self):
        if self.job:
            ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(self.job))
            self.job = None


class AmostradorGpu:
    """Lê memória usada e uso (%) da GPU NVIDIA a cada 250 ms enquanto o motor roda."""

    def __init__(self):
        self.memorias, self.usos, self.base = [], [], None
        self._proc = None

    def __enter__(self):
        exe = shutil.which("nvidia-smi")
        if not exe:
            return self
        try:
            linha = subprocess.run([exe, "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                                   capture_output=True, text=True, timeout=10).stdout.split("\n")[0]
            self.base = float(linha)
            self._proc = subprocess.Popen(
                [exe, "--query-gpu=memory.used,utilization.gpu", "--format=csv,noheader,nounits", "-lms", "250"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            threading.Thread(target=self._ler, daemon=True).start()
        except Exception:
            self._proc = None
        return self

    def _ler(self):
        for linha in self._proc.stdout:
            try:
                mem, uso = (float(x) for x in linha.split(",")[:2])
                self.memorias.append(mem)
                self.usos.append(uso)
            except ValueError:
                pass

    def __exit__(self, *_):
        if self._proc:
            self._proc.terminate()
            try:
                self._proc.wait(5)
            except subprocess.TimeoutExpired:
                self._proc.kill()

    def resumo(self):
        if not self.memorias or self.base is None:
            return None, None
        return max(self.memorias) - self.base, statistics.mean(self.usos)


# ---------------- Corpus e áudio ----------------

def ler_corpus(pasta):
    with open(pasta / "corpus.csv", encoding="utf-8-sig", newline="") as f:
        return [l for l in csv.DictReader(f) if (l.get("arquivo") or "").strip() and not l["arquivo"].startswith("#")]


def preparar_wav(original, cache):
    """Converte qualquer áudio (ogg/opus, mp3, m4a...) para WAV 16 kHz mono 16-bit (o que o Whisper usa)."""
    cache.mkdir(parents=True, exist_ok=True)
    destino = cache / (original.stem + ".wav")
    if not destino.exists() or destino.stat().st_mtime < original.stat().st_mtime:
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(original),
                        "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(destino)], check=True)
    with wave.open(str(destino)) as w:
        duracao = w.getnframes() / w.getframerate()
    return destino, duracao


# ---------------- Execução ----------------

_TEMPOS_WHISPERCPP = re.compile(r"whisper_print_timings:\s+(load|total) time\s*=\s*([\d.]+)\s*ms")


def _extrair_metricas(saida_texto):
    met = {}
    for linha in saida_texto.splitlines():
        if linha.startswith("METRICAS "):
            try:
                met.update(json.loads(linha[9:]))
            except json.JSONDecodeError:
                pass
    # whisper.cpp imprime os próprios tempos no stderr
    achados = dict((k, float(v) / 1000) for k, v in _TEMPOS_WHISPERCPP.findall(saida_texto))
    if "load" in achados and "total" in achados and "carga_s" not in met:
        met["carga_s"] = achados["load"]
        met["transcricao_s"] = achados["total"] - achados["load"]
    return met


def caminho_curto(arg):
    """Programas nativos como o whisper.cpp não abrem caminhos com acento no Windows
    ("Área de Trabalho" vira "�rea"). Troca pelo nome curto 8.3 (só ASCII), que aponta
    para o mesmo arquivo. Se o arquivo ainda não existe (saída), encurta só a pasta."""
    if os.name != "nt" or arg.isascii():
        return arg

    def curto(p):
        buf = ctypes.create_unicode_buffer(1024)
        n = ctypes.windll.kernel32.GetShortPathNameW(str(p), buf, 1024)
        return buf.value if 0 < n < 1024 and buf.value.isascii() else None

    p = Path(arg)
    if p.exists():
        return curto(p) or arg
    if p.parent.exists() and p.name.isascii():
        pasta = curto(p.parent)
        return str(Path(pasta) / p.name) if pasta else arg
    return arg


def montar_comando(motor, campos):
    return [caminho_curto(str(parte).format(**campos)) for parte in motor["comando"]]


def rodar_uma_vez(comando, saida, timeout, env):
    alvo_txt = Path(str(saida) + ".txt")
    if alvo_txt.exists():
        alvo_txt.unlink()
    grupo = GrupoDeProcessos()
    try:
        with AmostradorGpu() as gpu:
            t0 = time.perf_counter()
            proc = grupo.iniciar(comando, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env,
                                 cwd=str(RAIZ))
            try:
                log, _ = proc.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                proc.kill()
                log, _ = proc.communicate()
                raise RuntimeError(f"tempo esgotado ({timeout}s)")
            parede = time.perf_counter() - t0
        ram, cpu = grupo.medidas()
    finally:
        grupo.fechar()  # encerra qualquer filho que tenha ficado para trás
    log = log.decode("utf-8", errors="replace")
    if proc.returncode != 0:
        raise RuntimeError(f"código {proc.returncode}:\n{log[-2000:]}")
    if not alvo_txt.exists():
        raise RuntimeError(f"o motor não gravou {alvo_txt.name}:\n{log[-2000:]}")
    texto = alvo_txt.read_text(encoding="utf-8", errors="replace").strip()
    gpu_mem, gpu_uso = gpu.resumo()
    return {"texto": texto, "parede_s": parede, "ram_pico_mb": ram, "cpu_s": cpu,
            "gpu_mem_pico_mb": gpu_mem, "gpu_uso_medio": gpu_uso, **_extrair_metricas(log)}, log


def principal():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--motores", nargs="*", help="nomes dos motores (padrão: todos os ativos)")
    p.add_argument("--repeticoes", type=int, default=3)
    p.add_argument("--refazer", action="store_true")
    p.add_argument("--corpus", type=Path, default=RAIZ / "corpus")
    p.add_argument("--resultados", type=Path, default=RAIZ / "resultados")
    p.add_argument("--config", type=Path, default=RAIZ / "configs" / "motores.json")
    p.add_argument("--timeout", type=int, default=1800)
    a = p.parse_args()

    config = json.loads(a.config.read_text(encoding="utf-8"))
    motores = [m for m in config["motores"] if (m["nome"] in a.motores if a.motores else m.get("ativo"))]
    if not motores:
        sys.exit("Nenhum motor selecionado (veja configs/motores.json).")
    corpus = ler_corpus(a.corpus)
    if not corpus:
        sys.exit(f"Corpus vazio: preencha {a.corpus / 'corpus.csv'}")

    variaveis = {k: str((RAIZ / v).resolve()) if not Path(v).is_absolute() else v
                 for k, v in config.get("caminhos", {}).items()}
    variaveis.update({k: str(v) for k, v in config.get("parametros", {}).items()})
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}

    for motor in motores:
        pasta = a.resultados / motor["nome"]
        pasta.mkdir(parents=True, exist_ok=True)
        print(f"\n=== {motor['nome']} ===")
        for item in corpus:
            original = a.corpus / "audios" / item["arquivo"]
            destino = pasta / (Path(item["arquivo"]).stem + ".json")
            if destino.exists() and not a.refazer:
                print(f"  {item['arquivo']}: já medido (use --refazer)")
                continue
            if not original.exists():
                print(f"  {item['arquivo']}: ARQUIVO NÃO ENCONTRADO em {original.parent}")
                continue
            wav, duracao = preparar_wav(original, a.corpus / ".cache-wav")
            saida = pasta / ".tmp" / Path(item["arquivo"]).stem
            saida.parent.mkdir(exist_ok=True)
            campos = {**variaveis, "python": sys.executable, "raiz": str(RAIZ), "wav": str(wav),
                      "original": str(original), "saida": str(saida)}
            comando = montar_comando(motor, campos)
            rodadas = []
            try:
                for r in range(max(1, a.repeticoes)):
                    medida, log = rodar_uma_vez(comando, saida, a.timeout, env)
                    rodadas.append(medida)
                    print(f"  {item['arquivo']} [{r + 1}/{a.repeticoes}] {medida['parede_s']:.1f}s")
            except Exception as erro:
                print(f"  {item['arquivo']}: ERRO {erro}")
                (pasta / (Path(item["arquivo"]).stem + ".erro.txt")).write_text(str(erro), encoding="utf-8")
                continue

            mediana = lambda chave: (statistics.median([x[chave] for x in rodadas if x.get(chave) is not None])
                                     if any(x.get(chave) is not None for x in rodadas) else None)
            maximo = lambda chave: max((x[chave] for x in rodadas if x.get(chave) is not None), default=None)
            textos = {x["texto"] for x in rodadas}
            proc_s = mediana("transcricao_s") or mediana("parede_s")
            resultado = {
                "motor": motor["nome"], "arquivo": item["arquivo"], "texto": rodadas[0]["texto"],
                "textos_diferentes_entre_rodadas": len(textos) > 1,
                "duracao_audio_s": round(duracao, 2), "repeticoes": len(rodadas),
                "parede_mediana_s": mediana("parede_s"), "carga_mediana_s": mediana("carga_s"),
                "transcricao_mediana_s": mediana("transcricao_s"),
                "rtf": (proc_s / duracao) if duracao and proc_s else None,
                "ram_pico_mb": maximo("ram_pico_mb"),
                "cpu_nucleos_medio": (mediana("cpu_s") / mediana("parede_s")) if mediana("cpu_s") else None,
                "gpu_mem_pico_mb": maximo("gpu_mem_pico_mb"), "gpu_uso_medio": mediana("gpu_uso_medio"),
                "comando": comando, "data": datetime.now().isoformat(timespec="seconds"),
            }
            destino.write_text(json.dumps(resultado, ensure_ascii=False, indent=2), encoding="utf-8")
        shutil.rmtree(pasta / ".tmp", ignore_errors=True)
    print("\nPronto. Gere o relatório com: python scripts/relatorio.py")


if __name__ == "__main__":
    principal()
