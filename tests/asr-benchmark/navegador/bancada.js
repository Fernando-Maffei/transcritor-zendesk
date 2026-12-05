// Reproduz o motor de áudio de offscreen.js fora da extensão, para medir a configuração atual
// e variações (dtype, modelo) com os mesmos áudios do corpus.
// Servido por scripts/servidor_navegador.py a partir da RAIZ DO PROJETO, para usar o mesmo lib/.
import { pipeline, env } from "/lib/transformers.min.js";

env.useWasmCache = false;
env.backends.onnx.wasm.wasmPaths = {
  mjs: "/lib/ort-wasm-simd-threaded.asyncify.mjs",
  wasm: "/lib/ort-wasm-simd-threaded.asyncify.wasm"
};
if (self.crossOriginIsolated) {
  env.backends.onnx.wasm.numThreads = Math.min(navigator.hardwareConcurrency || 4, 4); // igual à v0.23.2
}

const SR = 16000;
const OPCOES_TRANSCRICAO = { language: "portuguese", task: "transcribe" }; // igual à extensão
const $ = id => document.getElementById(id);
const log = texto => { $("log").textContent += texto + "\n"; $("log").scrollTop = 1e9; };

// Mesma escolha automática de offscreen.js (escolherConfiguracao)
async function configuracaoDaExtensao() {
  try {
    const adaptador = await navigator.gpu?.requestAdapter();
    if (adaptador) {
      const temFp16 = adaptador.features.has("shader-f16");
      return { device: "webgpu", enc: temFp16 ? "fp16" : "fp32", dec: "q4" };
    }
  } catch { /* sem WebGPU */ }
  return { device: "wasm", enc: "q8", dec: "q8" };
}

const PRESETS = {
  "atual": async () => ({ modelo: "onnx-community/whisper-small", ...(await configuracaoDaExtensao()) }),
  "small-webgpu-fp32": async () => ({ modelo: "onnx-community/whisper-small", device: "webgpu", enc: "fp32", dec: "fp32" }),
  "small-webgpu-fp16-q8": async () => ({ modelo: "onnx-community/whisper-small", device: "webgpu", enc: "fp16", dec: "q8" }),
  "small-wasm-q8": async () => ({ modelo: "onnx-community/whisper-small", device: "wasm", enc: "q8", dec: "q8" }),
  // q8 é lento na WebGPU (Etapa 0: small com decoder q8 deu RTF 1,14); fp16 é o formato nativo da GPU
  "turbo-webgpu-fp16": async () => ({ modelo: "onnx-community/whisper-large-v3-turbo", device: "webgpu", enc: "fp16", dec: "fp16" }),
  "turbo-webgpu-fp16-q8": async () => ({ modelo: "onnx-community/whisper-large-v3-turbo", device: "webgpu", enc: "fp16", dec: "q8" }),
  "personalizado": null
};

for (const nome of Object.keys(PRESETS)) $("preset").add(new Option(nome, nome));

async function aplicarPreset() {
  const fabrica = PRESETS[$("preset").value];
  if (!fabrica) return;
  const c = await fabrica();
  $("modelo").value = c.modelo;
  $("device").value = c.device;
  $("enc").value = c.enc;
  $("dec").value = c.dec;
  atualizarNome();
}
function atualizarNome() {
  const curto = $("modelo").value.split("/").pop();
  $("nome").value = `navegador-${$("preset").value === "atual" ? "atual-" : ""}${curto}-${$("device").value}-enc${$("enc").value}-dec${$("dec").value}`;
}
$("preset").addEventListener("change", aplicarPreset);
for (const id of ["modelo", "device", "enc", "dec"]) $(id).addEventListener("change", () => { $("preset").value = "personalizado"; atualizarNome(); });
// Áudios a transcrever: escolhidos à mão ou lidos do corpus.csv (mesma lista do medir.py)
let selecionados = [];
function mostrarSelecionados(origem) {
  $("selecionados").textContent = selecionados.length
    ? `${selecionados.length} áudio(s) (${origem}): ${selecionados.map(f => f.name).join(", ")}` : "";
  $("rodar").disabled = !selecionados.length;
}
$("arquivos").addEventListener("change", () => {
  selecionados = [...$("arquivos").files];
  mostrarSelecionados("escolhidos");
});
$("usarCorpus").addEventListener("click", async () => {
  try {
    const base = new URL("../corpus/", location.href);
    const csv = await (await fetch(new URL("corpus.csv", base))).text();
    const nomes = csv.split(/\r?\n/).slice(1)
      .map(l => l.split(",")[0].trim())
      .filter(n => n && !n.startsWith("#"));
    selecionados = [];
    for (const nome of nomes) {
      const r = await fetch(new URL("audios/" + encodeURIComponent(nome), base));
      if (!r.ok) { log(`${nome}: não encontrado (HTTP ${r.status})`); continue; }
      selecionados.push(new File([await r.blob()], nome));
    }
    mostrarSelecionados("corpus.csv");
  } catch (erro) {
    log("Não consegui ler o corpus: " + erro);
  }
});

// Mesma decodificação de offscreen.js: AudioContext a 16 kHz, canal 0
async function decodificarAudio(arquivo) {
  const contexto = new AudioContext({ sampleRate: SR });
  const audio = await contexto.decodeAudioData(await arquivo.arrayBuffer());
  await contexto.close();
  return audio.getChannelData(0);
}

let resultados = null;

$("rodar").addEventListener("click", async () => {
  $("rodar").disabled = $("baixar").disabled = $("salvar").disabled = true;
  const config = { modelo: $("modelo").value, device: $("device").value, enc: $("enc").value, dec: $("dec").value };
  const motor = $("nome").value.trim() || "navegador";
  resultados = { motor, config, navegador: navigator.userAgent, data: new Date().toISOString(), resultados: [] };
  try {
    log(`Carregando ${config.modelo} (${config.device}, encoder ${config.enc}, decoder ${config.dec})…`);
    const t0 = performance.now();
    const transcritor = await pipeline("automatic-speech-recognition", config.modelo, {
      device: config.device,
      dtype: { encoder_model: config.enc, decoder_model_merged: config.dec }
    });
    await transcritor(new Float32Array(SR), OPCOES_TRANSCRICAO); // aquecimento, como na extensão
    const carga = (performance.now() - t0) / 1000;
    log(`Pronto em ${carga.toFixed(1)}s`);
    resultados.carga_s = carga;

    for (const arquivo of selecionados) {
      try {
        const amostras = await decodificarAudio(arquivo);
        const longo = amostras.length > 30 * SR;
        const t1 = performance.now();
        const r = await transcritor(amostras, {
          ...OPCOES_TRANSCRICAO,
          ...(longo ? { chunk_length_s: 30, stride_length_s: 5 } : {})
        });
        const tempo = (performance.now() - t1) / 1000;
        const duracao = amostras.length / SR;
        resultados.resultados.push({ arquivo: arquivo.name, texto: r.text.trim(), transcricao_s: tempo, duracao_audio_s: duracao });
        log(`${arquivo.name}: ${duracao.toFixed(1)}s de áudio em ${tempo.toFixed(1)}s`);
      } catch (erro) {
        log(`${arquivo.name}: ERRO ${erro}`);
      }
    }
    log("Terminado. Clique em \"Salvar em resultados/\" (ou baixe o .json e importe com scripts/importar_navegador.py)");
  } catch (erro) {
    log("ERRO: " + (erro?.stack || erro));
  }
  $("rodar").disabled = false;
  $("baixar").disabled = $("salvar").disabled = !resultados?.resultados.length;
});

$("salvar").addEventListener("click", async () => {
  try {
    const r = await fetch("/api/salvar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(resultados)
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`);
    log(`Salvo: ${j.salvos} resultado(s) em ${j.pasta}`);
  } catch (erro) {
    log("Não consegui salvar: " + erro.message + " (use o botão Baixar)");
  }
});

$("baixar").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(resultados, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${resultados.motor}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

(async () => {
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null);
  $("ambiente").innerHTML =
    `crossOriginIsolated: <b>${self.crossOriginIsolated}</b> · WebGPU: <b>${gpu ? "sim" : "não"}</b>` +
    (gpu ? ` · shader-f16: <b>${gpu.features.has("shader-f16")}</b>` : "") +
    (self.crossOriginIsolated ? "" : ` <span class="aviso">(abra pelo servidor_navegador.py)</span>`);
  $("preset").value = "atual";
  await aplicarPreset();
})();
