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

// Baixa a imagem pela extensão (sem as travas de CORS da página)
async function baixarImagem(url) {
  const resposta = await fetch(url, { credentials: "include" });
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
  const tipo = resposta.headers.get("content-type") || "image/png";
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
  if (msg.tipo === "offscreen-ocioso") {
    fecharOffscreen();
    return;
  }
  let tarefa;
  if (ROTAS[msg.tipo]) {
    pedidosNoOffscreen++;
    tarefa = garantirOffscreen()
      .then(() => chrome.runtime.sendMessage(ROTAS[msg.tipo](msg)))
      .finally(() => { pedidosNoOffscreen--; });
  } else if (msg.tipo === "anydesk-conectar") {
    // Conector do Windows (conector-anydesk\ConectorAnyDesk.exe) → roda AnyDesk.exe <ID>
    tarefa = chrome.runtime.sendNativeMessage(HOST_ANYDESK, { id: msg.id });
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
