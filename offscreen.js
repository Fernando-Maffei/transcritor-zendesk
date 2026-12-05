// ===== Economia de memória =====
// Este documento só existe enquanto há trabalho. Cada motor (Whisper para áudio,
// Tesseract para imagem) só é carregado quando é usado pela primeira vez. Depois de
// OCIOSO_MS sem nenhuma tarefa, avisa o background, que fecha o documento e devolve
// toda a memória ao computador. O próximo pedido abre tudo de novo.
const OCIOSO_MS = 5 * 60 * 1000;
let tarefas = 0;
let relogioOcioso = null;

function comecarTarefa() {
  tarefas++;
  clearTimeout(relogioOcioso);
}

function terminarTarefa() {
  tarefas = Math.max(0, tarefas - 1);
  clearTimeout(relogioOcioso);
  if (tarefas === 0) {
    relogioOcioso = setTimeout(() => {
      if (tarefas === 0) chrome.runtime.sendMessage({ tipo: "offscreen-ocioso" }).catch(() => {});
    }, OCIOSO_MS);
  }
}

// Biblioteca do Whisper: só é lida quando a primeira transcrição é pedida
let bibliotecaWhisper = null;
function carregarBibliotecaWhisper() {
  bibliotecaWhisper ||= import("./lib/transformers.min.js").then(({ pipeline, env }) => {
    // Usa o motor que está dentro da extensão, em vez de buscar na internet
    env.useWasmCache = false;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: chrome.runtime.getURL("lib/ort-wasm-simd-threaded.asyncify.mjs"),
      wasm: chrome.runtime.getURL("lib/ort-wasm-simd-threaded.asyncify.wasm")
    };
    // Multithread no WASM (usado só como plano B): exige crossOriginIsolated,
    // ativado pelas chaves cross_origin_* do manifest.json. Até 4 threads (cada uma usa memória).
    if (self.crossOriginIsolated) {
      env.backends.onnx.wasm.numThreads = Math.min(navigator.hardwareConcurrency || 4, 4);
    }
    return pipeline;
  });
  bibliotecaWhisper.catch(() => { bibliotecaWhisper = null; });
  return bibliotecaWhisper;
}

const MODELO = "onnx-community/whisper-small";
const SR = 16000;
const OPCOES_TRANSCRICAO = { language: "portuguese", task: "transcribe" };

// Escolhe a configuração mais rápida disponível nesta máquina.
// Benchmark (Intel Iris Xe, áudio de 20s):
//   webgpu enc fp16 + dec q4 → 5.4s   ← melhor
//   webgpu enc fp32 + dec q4 → 22.8s
//   wasm q8 (8 threads)      → 15.3s
async function escolherConfiguracao() {
  try {
    const adaptador = await navigator.gpu?.requestAdapter();
    if (adaptador) {
      const temFp16 = adaptador.features.has("shader-f16");
      return {
        device: "webgpu",
        dtype: { encoder_model: temFp16 ? "fp16" : "fp32", decoder_model_merged: "q4" }
      };
    }
  } catch { /* sem WebGPU: cai para WASM */ }

  return { device: "wasm", dtype: { encoder_model: "q8", decoder_model_merged: "q8" } };
}

let modelo = null;

function carregarModelo() {
  if (!modelo) {
    modelo = (async () => {
      const pipeline = await carregarBibliotecaWhisper();
      const opcoes = await escolherConfiguracao();
      const t0 = performance.now();
      const transcritor = await pipeline("automatic-speech-recognition", MODELO, opcoes);

      // Aquecimento: a primeira inferência compila shaders/inicializa sessões.
      await transcritor(new Float32Array(SR), OPCOES_TRANSCRICAO);

      console.info(
        `[Transcritor] Pronto em ${((performance.now() - t0) / 1000).toFixed(1)}s ` +
        `(${opcoes.device}, encoder ${opcoes.dtype.encoder_model}, decoder ${opcoes.dtype.decoder_model_merged})`
      );
      return transcritor;
    })();
    modelo.catch(() => { modelo = null; });
  }
  return modelo;
}

async function decodificarAudio(base64) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const contexto = new AudioContext({ sampleRate: SR });
  const audio = await contexto.decodeAudioData(bytes.buffer);
  await contexto.close();
  return audio.getChannelData(0);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.tipo !== "offscreen-transcrever") return;

  comecarTarefa();
  (async () => {
    try {
      const transcritor = await carregarModelo();
      const amostras = await decodificarAudio(msg.audio);

      // Chunking só quando o áudio passa de 30s
      const longo = amostras.length > 30 * SR;

      const t0 = performance.now();
      const resultado = await transcritor(amostras, {
        ...OPCOES_TRANSCRICAO,
        ...(longo ? { chunk_length_s: 30, stride_length_s: 5 } : {})
      });
      console.info(
        `[Transcritor] ${(amostras.length / SR).toFixed(1)}s de áudio em ` +
        `${((performance.now() - t0) / 1000).toFixed(1)}s`
      );

      sendResponse({ texto: resultado.text.trim() });
    } catch (erro) {
      console.error("[Transcritor]", erro);
      sendResponse({ erro: String(erro) });
    } finally {
      terminarTarefa();
    }
  })();

  return true;
});
// ===== OCR (Tesseract.js) para achar IDs do AnyDesk em imagens =====
// Tudo vem de dentro da extensão (lib/tesseract), nada é baixado da internet.
const PASTA_OCR = chrome.runtime.getURL("lib/tesseract");
let leitorOcr = null;

function carregarOcr() {
  if (!leitorOcr) {
    leitorOcr = import("./lib/tesseract/tesseract.esm.min.js").then(({ default: Tesseract }) => Tesseract.createWorker("eng", 1 /* só LSTM */, {
      workerPath: `${PASTA_OCR}/worker.min.js`,
      corePath: PASTA_OCR,
      langPath: PASTA_OCR,
      workerBlobURL: false,
      cacheMethod: "none",
      gzip: true
    }));
    leitorOcr.catch(() => { leitorOcr = null; });
  }
  return leitorOcr;
}

// Prepara a imagem para o OCR: aumenta miniaturas, passa para cinza, estica o
// contraste e, se for tela escura (texto claro), inverte as cores.
// Resultado: sempre texto escuro em fundo claro.
async function prepararImagem(dataUrl) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const escala = Math.min(4, Math.max(1, 1600 / Math.max(bitmap.width, bitmap.height)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = img.data;
  const cinza = new Uint8ClampedArray(px.length / 4);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    cinza[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    hist[cinza[j]]++;
  }
  // Ignora 1% dos pixels mais claros/escuros para achar o contraste real
  const corte = cinza.length * 0.01;
  let min = 0, max = 255, soma = 0;
  for (soma = 0; min < 255 && (soma += hist[min]) < corte; min++);
  for (soma = 0; max > 0 && (soma += hist[max]) < corte; max--);
  const faixa = Math.max(1, max - min);
  let media = 0;
  for (let j = 0; j < cinza.length; j++) media += cinza[j];
  const inverter = media / cinza.length < 110;

  // Texto colorido (ex.: ID em vermelho): no cinza, vermelho sobre fundo escuro quase
  // some (vermelho puro vira cinza 76). Mede a "cor" de cada pixel (diferença entre o
  // canal mais forte e o mais fraco): branco, preto e cinza dão ~0; vermelho, azul etc. dão alto.
  const croma = new Uint8ClampedArray(cinza.length);
  const histCroma = new Uint32Array(256);
  let coloridos = 0;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    croma[j] = Math.max(r, g, b) - Math.min(r, g, b);
    histCroma[croma[j]]++;
    if (croma[j] >= 70) coloridos++;
  }

  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    let v = ((cinza[j] - min) * 255) / faixa;
    if (inverter) v = 255 - v;
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);

  // Só vale a leitura extra se há "um pouco" de cor: letra colorida ocupa pouco da imagem.
  // Imagem toda colorida (foto, fundo azul) ou sem cor nenhuma não ganha nada com isso.
  const parteColorida = coloridos / cinza.length;
  let cor = null;
  if (parteColorida >= 0.0005 && parteColorida <= 0.35) {
    let topo = 255;
    for (let soma = 0; topo > 0 && (soma += histCroma[topo]) < cinza.length * 0.002; topo--);
    const base = 30; // ruído de cor de foto/JPEG fica abaixo disso
    const escalaCroma = 255 / Math.max(1, topo - base);
    cor = document.createElement("canvas");
    cor.width = canvas.width;
    cor.height = canvas.height;
    const ctxCor = cor.getContext("2d", { willReadFrequently: true });
    const imgCor = ctxCor.createImageData(canvas.width, canvas.height);
    const pc = imgCor.data;
    for (let i = 0, j = 0; i < pc.length; i += 4, j++) {
      // Colorido vira preto, o resto vira branco: texto escuro em fundo claro
      const v = 255 - Math.min(255, Math.max(0, (croma[j] - base) * escalaCroma));
      pc[i] = pc[i + 1] = pc[i + 2] = v;
      pc[i + 3] = 255;
    }
    ctxCor.putImageData(imgCor, 0, 0);
  }
  return { canvas, cor, parteColorida };
}

// Limiar de Otsu: o tom de cinza que melhor separa letra de fundo
function limiarOtsu(hist, total) {
  let somaTotal = 0;
  for (let t = 0; t < 256; t++) somaTotal += t * hist[t];
  let somaFundo = 0, pesoFundo = 0, melhor = 0, limiar = 128;
  for (let t = 0; t < 256; t++) {
    pesoFundo += hist[t];
    if (!pesoFundo) continue;
    const pesoFrente = total - pesoFundo;
    if (!pesoFrente) break;
    somaFundo += t * hist[t];
    const m1 = somaFundo / pesoFundo, m2 = (somaTotal - somaFundo) / pesoFrente;
    const variancia = pesoFundo * pesoFrente * (m1 - m2) ** 2;
    if (variancia > melhor) { melhor = variancia; limiar = t; }
  }
  return limiar;
}

// Recorta UMA linha com número, aumenta até a letra ficar num tamanho bom para o
// Tesseract (~40px), deixa preto e branco puro e põe uma margem branca em volta.
// É aqui que um "485 279 365" pequeno ou borrado num print grande passa a ser lido certo.
const ALTURA_IDEAL = 40;
function recortarLinha(origem, caixa) {
  const h = caixa.y1 - caixa.y0;
  const folgaY = Math.round(h * 0.35), folgaX = Math.round(h * 0.8);
  const x0 = Math.max(0, caixa.x0 - folgaX), y0 = Math.max(0, caixa.y0 - folgaY);
  const x1 = Math.min(origem.width, caixa.x1 + folgaX), y1 = Math.min(origem.height, caixa.y1 + folgaY);
  const escala = Math.min(6, Math.max(1, ALTURA_IDEAL / Math.max(1, h)));
  const borda = 24;
  const largura = Math.max(1, Math.round((x1 - x0) * escala));
  const altura = Math.max(1, Math.round((y1 - y0) * escala));

  const canvas = document.createElement("canvas");
  canvas.width = largura + borda * 2;
  canvas.height = altura + borda * 2;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(origem, x0, y0, x1 - x0, y1 - y0, borda, borda, largura, altura);

  const img = ctx.getImageData(borda, borda, largura, altura);
  const px = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) hist[px[i]]++;
  const limiar = limiarOtsu(hist, px.length / 4);
  let escuros = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] <= limiar) escuros++;
  // A letra ocupa a minoria dos pixels; se o "escuro" for maioria, o recorte está invertido
  const inverter = escuros > px.length / 8;
  for (let i = 0; i < px.length; i += 4) {
    let preto = px[i] <= limiar;
    if (inverter) preto = !preto;
    px[i] = px[i + 1] = px[i + 2] = preto ? 0 : 255;
  }
  ctx.putImageData(img, borda, borda);
  return canvas;
}

// Quantos "dígitos" a linha tem, contando letras que o OCR troca por número (O→0, l→1...)
const contarDigitos = texto => (texto.match(/[0-9OoQDIl|SB]/g) || []).length;

function sobrepoe(a, b) {
  const altura = Math.min(a.y1 - a.y0, b.y1 - b.y0);
  const vertical = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const horizontal = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  return vertical > altura * 0.5 && horizontal > 0;
}

// Linhas que valem a re-leitura focada: com 7 a 16 "dígitos", sem repetir a mesma linha
// (as duas primeiras leituras costumam achar a mesma), as de letra maior primeiro.
const MAX_RECORTES = 6;
function linhasParaFoco(linhas) {
  const escolhidas = [];
  const candidatas = linhas
    .filter(l => l.caixa && contarDigitos(l.texto) >= 7 && contarDigitos(l.texto) <= 16)
    .sort((a, b) => b.altura - a.altura || contarDigitos(b.texto) - contarDigitos(a.texto));
  for (const l of candidatas) {
    const igual = escolhidas.find(e => sobrepoe(e.caixa, l.caixa));
    if (igual) {
      // Junta as caixas para o recorte pegar o número inteiro
      igual.caixa = {
        x0: Math.min(igual.caixa.x0, l.caixa.x0), y0: Math.min(igual.caixa.y0, l.caixa.y0),
        x1: Math.max(igual.caixa.x1, l.caixa.x1), y1: Math.max(igual.caixa.y1, l.caixa.y1)
      };
      continue;
    }
    if (escolhidas.length < MAX_RECORTES) escolhidas.push({ caixa: { ...l.caixa }, altura: l.altura });
  }
  return escolhidas;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.tipo !== "offscreen-ocr") return;

  comecarTarefa();
  (async () => {
    try {
      const leitor = await carregarOcr();
      const t0 = performance.now();
      const { canvas, cor, parteColorida } = await prepararImagem(msg.imagem);
      const linhas = [];
      // Cada linha lida vem com posição (caixa), altura (tamanho da letra), confiança e
      // qual leitura a encontrou. A extensão junta as leituras da mesma linha e vota.
      const guardar = (data, passe, fixo) => {
        for (const bloco of data.blocks || [])
          for (const par of bloco.paragraphs)
            for (const l of par.lines) {
              const texto = l.text.trim();
              if (!texto) continue;
              const { x0, y0, x1, y1 } = l.bbox;
              linhas.push({
                texto, passe, confianca: l.confidence,
                altura: fixo ? fixo.altura : y1 - y0,
                caixa: fixo ? fixo.caixa : { x0, y0, x1, y1 }
              });
            }
      };

      // 1ª leitura: texto normal (pega também "AnyDesk", "ID", etc.)
      await leitor.setParameters({ tessedit_pageseg_mode: "3", tessedit_char_whitelist: "" });
      guardar((await leitor.recognize(canvas, {}, { blocks: true })).data, "texto");

      // 2ª leitura: só números, procurando em qualquer canto (fotos, prints bagunçados)
      await leitor.setParameters({ tessedit_pageseg_mode: "11", tessedit_char_whitelist: "0123456789 " });
      guardar((await leitor.recognize(canvas, {}, { blocks: true })).data, "numeros");

      // Leitura extra só do que é colorido (ID em vermelho, azul...), números em qualquer canto
      if (cor) guardar((await leitor.recognize(cor, {}, { blocks: true })).data, "cor");

      // 3ª leitura: cada linha com cara de ID, recortada, ampliada e em preto e branco.
      // Linha achada na leitura de cor é recortada da imagem de cor (lá a letra tem contraste).
      const focos = [
        ...linhasParaFoco(linhas.filter(l => l.passe !== "cor")).map(f => ({ ...f, origem: canvas })),
        ...(cor ? linhasParaFoco(linhas.filter(l => l.passe === "cor")).slice(0, 3).map(f => ({ ...f, origem: cor })) : [])
      ];
      if (focos.length) {
        await leitor.setParameters({ tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789 " });
        for (const foco of focos) {
          const recorte = recortarLinha(foco.origem, foco.caixa);
          guardar((await leitor.recognize(recorte, {}, { blocks: true })).data, "foco", foco);
        }
      }

      console.info(`[Transcritor] OCR em ${((performance.now() - t0) / 1000).toFixed(1)}s (${focos.length} recorte(s)` +
        `${cor ? `, leitura de cor: ${(parteColorida * 100).toFixed(1)}% colorido` : ""})`);
      sendResponse({ linhas });
    } catch (erro) {
      console.error("[Transcritor] OCR", erro);
      sendResponse({ erro: String(erro) });
    } finally {
      terminarTarefa();
    }
  })();

  return true;
});
