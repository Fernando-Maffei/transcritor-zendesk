const HOST_ANYDESK = "com.transcritor.anydesk";

let criandoOffscreen = null;
let fechandoOffscreen = null;
let pedidosNoOffscreen = 0; // pedidos a caminho do documento offscreen

async function garantirOffscreen() {
  if (fechandoOffscreen) await fechandoOffscreen;
  const existentes = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (existentes.length > 0) return;

  if (!criandoOffscreen) {
    criandoOffscreen = chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["WORKERS"],
      justification: "Rodar o Whisper (transcrição de áudio) e o OCR (IDs do AnyDesk em imagens)"
    });
  }
  await criandoOffscreen;
  criandoOffscreen = null;
}

function bytesParaBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binario = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binario += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binario);
}

// ---------- Quem pode pedir o quê ----------
// Só aceita pedidos desta extensão: das páginas dela (painel, offscreen) ou dos content scripts
// rodando no Zendesk. Os content scripts dividem o processo com a página, então tudo o que
// chega deles é validado antes de ir para o conector do Windows ou para a rede.
const PAGINAS_DA_EXTENSAO = chrome.runtime.getURL("");
const HOSTS_ZENDESK = /(^|\.)(zendesk\.com|zdusercontent\.com)$/i;

function urlDoZendesk(texto) {
  try {
    const url = new URL(texto);
    return url.protocol === "https:" && HOSTS_ZENDESK.test(url.hostname);
  } catch {
    return false;
  }
}

function remetenteConfiavel(sender) {
  if (sender.id !== chrome.runtime.id) return false;
  const url = sender.url || "";
  return url.startsWith(PAGINAS_DA_EXTENSAO) || urlDoZendesk(url);
}

const ID_ANYDESK = /^\d{9,10}$/;

// Baixa a imagem pela extensão (sem as travas de CORS da página).
// Só de endereços do Zendesk (os mesmos de host_permissions) e só se for mesmo uma imagem.
async function baixarImagem(url) {
  if (!urlDoZendesk(url)) throw new Error("endereço de imagem fora do Zendesk");
  const resposta = await fetch(url, { credentials: "include" });
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
  const tipo = resposta.headers.get("content-type") || "image/png";
  if (!/^image\//i.test(tipo)) throw new Error(`não é imagem (${tipo})`);
  return { imagem: `data:${tipo};base64,${bytesParaBase64(await resposta.arrayBuffer())}` };
}

// Pedidos da página → documento offscreen (Whisper e OCR)
const ROTAS = {
  transcrever: msg => ({ tipo: "offscreen-transcrever", audio: msg.audio }),
  ocr: msg => ({ tipo: "offscreen-ocr", imagem: msg.imagem })
};

// O documento offscreen ficou parado: fecha e libera a memória do Whisper e do OCR
async function fecharOffscreen() {
  if (pedidosNoOffscreen > 0 || fechandoOffscreen) return;
  fechandoOffscreen = chrome.offscreen.closeDocument().catch(() => {});
  await fechandoOffscreen;
  fechandoOffscreen = null;
  console.info("[Transcritor] Motores descarregados (sem uso há alguns minutos)");
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.tipo !== "string" || !remetenteConfiavel(sender)) return;
  if (msg.tipo === "offscreen-ocioso") {
    if (sender.url?.startsWith(PAGINAS_DA_EXTENSAO)) fecharOffscreen();
    return;
  }
  let tarefa;
  if (ROTAS[msg.tipo]) {
    pedidosNoOffscreen++;
    tarefa = garantirOffscreen()
      .then(() => chrome.runtime.sendMessage(ROTAS[msg.tipo](msg)))
      .finally(() => { pedidosNoOffscreen--; });
  } else if (msg.tipo === "anydesk-conectar") {
    // Conector do Windows (%LOCALAPPDATA%\TranscritorZendesk\conector) → roda AnyDesk.exe <ID>.
    // O conector valida de novo; aqui já barra o que não for um ID de 9-10 dígitos.
    if (!ID_ANYDESK.test(String(msg.id ?? ""))) {
      sendResponse({ ok: false, erro: "ID inválido" });
      return;
    }
    tarefa = chrome.runtime.sendNativeMessage(HOST_ANYDESK, { id: String(msg.id) });
  } else if (msg.tipo === "anydesk-ping") {
    tarefa = chrome.runtime.sendNativeMessage(HOST_ANYDESK, { tipo: "ping" });
  } else if (msg.tipo === "baixar-imagem") {
    tarefa = baixarImagem(msg.url);
  } else {
    return;
  }

  tarefa.then(sendResponse).catch(erro => sendResponse({ erro: String(erro?.message || erro) }));
  return true; // avisa o Chrome que a resposta vai chegar depois
});
