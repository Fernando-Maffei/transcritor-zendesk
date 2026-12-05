console.log("[Transcritor] Extensão carregada!");

// Configurações escolhidas no painel da extensão (popup.html)
const TZ_CONFIG_PADRAO = { ocrAutomatico: true, botaoHistorico: true, anydeskCliente: "padrao", anydeskPrefixo: "" };

// Endereço (esquema de link) que abre o AnyDesk, conforme a documentação oficial (URL handler):
//   padrão           anydesk:<ID>
//   personalizado    anydesk-<prefixo>:<ID>
//   MSI personalizado anydesk:AnyDesk-<prefixo>_msi:<ID>
// Só é usado sem o conector do Windows (o conector acha o AnyDesk.exe certo sozinho).
// A mesma regra está em popup.js.
function tzProtocoloAnyDesk(config) {
  const prefixo = /^[A-Za-z0-9_]{1,40}$/.test(config?.anydeskPrefixo || "") ? config.anydeskPrefixo : "";
  if (prefixo && config.anydeskCliente === "personalizado") return `anydesk-${prefixo.toLowerCase()}:`;
  if (prefixo && config.anydeskCliente === "msi") return `anydesk:AnyDesk-${prefixo}_msi:`;
  return "anydesk:";
}
let tzConfig = { ...TZ_CONFIG_PADRAO };
const tzConfigPronta = chrome.storage.local.get("tzConfig")
  .then(r => { tzConfig = { ...TZ_CONFIG_PADRAO, ...(r.tzConfig || {}) }; })
  .catch(() => {});
chrome.storage.onChanged.addListener((mudancas, area) => {
  if (area === "local" && mudancas.tzConfig) tzConfig = { ...TZ_CONFIG_PADRAO, ...(mudancas.tzConfig.newValue || {}) };
});

function blobParaBase64(blob) {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(leitor.result.split(",")[1]);
    leitor.onerror = reject;
    leitor.readAsDataURL(blob);
  });
}

// ===== Transcritor: botão + resultado recolhível, no visual do Zendesk (Garden) =====
 
const ICONE_MIC = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5"/>
  <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2"/></svg>`;
 
const ICONE_SETA = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>`;
 
const ICONE_COPIAR = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/>
  <path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>`;

const ICONE_CHECK = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>`;

// Copia para a área de transferência. Se o navegador negar a API nova,
// usa o jeito antigo (selecionar um campo escondido e "copiar").
async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    const campo = document.createElement("textarea");
    campo.value = texto;
    campo.setAttribute("readonly", "");
    campo.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(campo);
    campo.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    campo.remove();
    return ok;
  }
}

const ICONE_NOTA = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M3.5 1.5h6l3 3v10h-9z"/><path d="M9.5 1.5v3h3M5.5 8h5M5.5 11h3"/></svg>`;

// ===== Nota interna pela API do Zendesk =====
// Usa a sessão do agente que já está logado (mesmo site, mesmos cookies). O Zendesk
// exige um token anti-CSRF nas alterações: vem do <meta> da página ou do /users/me.
let tokenCsrf = null;

async function obterTokenCsrf() {
  if (tokenCsrf) return tokenCsrf;
  tokenCsrf = document.querySelector('meta[name="csrf-token"]')?.content || null;
  if (!tokenCsrf) {
    const r = await fetch("/api/v2/users/me.json", { credentials: "same-origin" });
    if (r.ok) tokenCsrf = (await r.json())?.user?.authenticity_token || null;
  }
  if (!tokenCsrf) throw new Error("não achei o token de segurança do Zendesk (recarregue a página)");
  return tokenCsrf;
}

function ticketDaPagina() {
  return location.pathname.match(/\/agent\/tickets\/(\d+)/)?.[1] || null;
}

async function adicionarNotaInterna(ticket, texto) {
  const enviar = async () => fetch(`/api/v2/tickets/${ticket}.json`, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": await obterTokenCsrf() },
    body: JSON.stringify({ ticket: { comment: { body: texto, public: false } } })
  });

  let r = await enviar();
  if (r.status === 403 || r.status === 422) {
    tokenCsrf = null; // token velho: pega outro e tenta uma vez mais
    r = await enviar();
  }
  if (!r.ok) {
    let detalhe = "";
    try { const j = await r.json(); detalhe = j?.description || j?.error?.message || j?.error || ""; } catch {}
    throw new Error(`o Zendesk recusou (HTTP ${r.status}${detalhe ? `: ${detalhe}` : ""})`);
  }
}

function injetarEstilos() {
  if (document.getElementById("tz-estilos")) return;
  const style = document.createElement("style");
  style.id = "tz-estilos";
  style.textContent = `
    .tz-transcritor {
      --tz-texto: #2f3941; --tz-suave: #68737d; --tz-borda: #d8dcde;
      --tz-fundo: #f8f9f9; --tz-hover: rgba(31,115,183,.08); --tz-azul: #1f73b7;
      --tz-azul-hover: #144a75; --tz-erro: #cc3340;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 14px; line-height: 20px; color: var(--tz-texto);
      flex-basis: 100%; width: 100%; max-width: 560px; margin: 16px 0 4px; box-sizing: border-box;
    }
    .tz-transcritor.tz-escuro {
      --tz-texto: #e9ebed; --tz-suave: #a3abb2; --tz-borda: #49545c;
      --tz-fundo: rgba(255,255,255,.04); --tz-hover: rgba(82,147,199,.16); --tz-azul: #5293c7;
      --tz-azul-hover: #9ec5e4; --tz-erro: #eb6d75;
    }
    .tz-transcritor [hidden] { display: none !important; }
    .tz-barra { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .tz-botao, .tz-seta {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      height: 32px; padding: 0 12px; border: 1px solid var(--tz-azul); border-radius: 4px;
      background: transparent; color: var(--tz-azul); font: inherit; font-weight: 600;
      cursor: pointer; white-space: nowrap; transition: background .1s, color .1s, border-color .1s;
    }
    .tz-seta { width: 32px; padding: 0; border-color: transparent; color: var(--tz-suave); }
    .tz-copiar { border-color: transparent; color: var(--tz-suave); padding: 0 10px; }
    .tz-copiar.tz-copiado { color: var(--tz-azul); }
    .tz-nota-editor {
      margin-top: 8px; padding: 12px; border: 1px solid #f5ca78; border-radius: 4px; background: #fff8ed;
    }
    .tz-transcritor.tz-escuro .tz-nota-editor { border-color: #8a6a2f; background: rgba(245,202,120,.08); }
    .tz-nota-titulo { font-size: 12px; font-weight: 600; color: var(--tz-suave); margin-bottom: 6px; }
    .tz-nota-texto {
      display: block; width: 100%; min-height: 96px; box-sizing: border-box; padding: 8px 10px; resize: vertical;
      border: 1px solid var(--tz-borda); border-radius: 4px; background: transparent; color: var(--tz-texto);
      font: inherit;
    }
    .tz-nota-texto:focus { outline: none; border-color: var(--tz-azul); box-shadow: 0 0 0 2px rgba(31,115,183,.25); }
    .tz-nota-acoes { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
    .tz-nota-salvar { background: var(--tz-azul); color: #fff; }
    .tz-botao.tz-nota-salvar:hover:not(:disabled) { background: var(--tz-azul-hover); color: #fff; }
    .tz-nota-cancelar { border-color: transparent; color: var(--tz-suave); }
    .tz-nota-status { font-size: 12px; color: var(--tz-suave); }
    .tz-nota-status.tz-erro { color: var(--tz-erro); }
    .tz-botao:hover:not(:disabled), .tz-seta:hover { background: var(--tz-hover); color: var(--tz-azul-hover); border-color: var(--tz-azul-hover); }
    .tz-seta:hover { border-color: transparent; }
    .tz-botao:focus-visible, .tz-seta:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(31,115,183,.35); }
    .tz-botao:disabled { cursor: default; opacity: .6; }
    .tz-seta svg { transition: transform .15s; }
    .tz-seta[aria-expanded="false"] svg { transform: rotate(-90deg); }
    .tz-rotulo-seta { font-size: 12px; color: var(--tz-suave); }
    .tz-resultado {
      margin-top: 8px; padding: 12px 16px; border: 1px solid var(--tz-borda); border-radius: 4px;
      background: var(--tz-fundo); white-space: pre-wrap; word-break: break-word;
    }
    .tz-resultado[hidden] { display: none; }
    .tz-resultado.tz-erro { border-color: var(--tz-erro); color: var(--tz-erro); }
    .tz-girando { width: 14px; height: 14px; border: 2px solid currentColor; border-right-color: transparent;
      border-radius: 50%; animation: tz-giro .7s linear infinite; }
    @keyframes tz-giro { to { transform: rotate(360deg); } }
  `;
  document.head.appendChild(style);
}
 
// Detecta se o Zendesk está no tema escuro olhando o fundo real atrás do áudio
function temaEscuro(el) {
  for (let n = el; n; n = n.parentElement) {
    const m = getComputedStyle(n).backgroundColor.match(/[\d.]+/g);
    if (m && (m[3] === undefined || +m[3] > 0.5)) {
      const [r, g, b] = m.map(Number);
      return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
    }
  }
  return false;
}
 
// Coloca o bloco ABAIXO do player visível.
// O <audio> do Zendesk fica escondido ANTES do player desenhado, então inserir
// "depois do audio" deixava o botão em cima. Aqui subimos até o primeiro
// container visível (com altura) que empilha os filhos na vertical, e o bloco
// entra como último filho dele, ou seja, embaixo do player.
function emLinha(el) {
  const cs = getComputedStyle(el);
  return (cs.display.includes("flex") && !cs.flexDirection.startsWith("column")) || cs.display.includes("grid");
}

function inserirAbaixo(audio, bloco, tentativa = 0) {
  let n = audio.parentElement;
  for (let nivel = 0; n && nivel < 6; nivel++, n = n.parentElement) {
    if (n.getBoundingClientRect().height >= 40 && !emLinha(n)) {
      n.appendChild(bloco);
      return;
    }
  }
  // O player ainda não foi desenhado: tenta de novo daqui a pouco
  if (tentativa < 10) {
    setTimeout(() => inserirAbaixo(audio, bloco, tentativa + 1), 300);
  } else {
    (audio.parentElement || audio).insertAdjacentElement("afterend", bloco);
  }
}

function adicionarBotao(audio) {
  if (audio.dataset.transcritor) return;
  audio.dataset.transcritor = "ok";
  injetarEstilos();
 
  const bloco = document.createElement("div");
  bloco.className = "tz-transcritor" + (temaEscuro(audio) ? " tz-escuro" : "");
  bloco.innerHTML = `
    <div class="tz-barra">
      <button type="button" class="tz-botao">${ICONE_MIC}<span>Transcrever</span></button>
      <button type="button" class="tz-seta" aria-expanded="true" title="Esconder transcrição" hidden>${ICONE_SETA}</button>
      <span class="tz-rotulo-seta" hidden>Transcrição oculta</span>
      <button type="button" class="tz-botao tz-copiar" title="Copiar a transcrição" hidden>${ICONE_COPIAR}<span>Copiar</span></button>
      <button type="button" class="tz-botao tz-copiar tz-nota" title="Revisar e salvar a transcrição como nota interna do ticket" hidden>${ICONE_NOTA}<span>Nota interna</span></button>
    </div>
    <div class="tz-resultado" hidden></div>
    <div class="tz-nota-editor" hidden>
      <div class="tz-nota-titulo">Nota interna (só agentes veem) — confira antes de salvar</div>
      <textarea class="tz-nota-texto" spellcheck="true"></textarea>
      <div class="tz-nota-acoes">
        <button type="button" class="tz-botao tz-nota-salvar"><span>Adicionar nota interna</span></button>
        <button type="button" class="tz-botao tz-nota-cancelar">Cancelar</button>
        <span class="tz-nota-status" role="status"></span>
      </div>
    </div>`;
 
  const botao = bloco.querySelector(".tz-botao");
  const rotuloBotao = botao.querySelector("span");
  const seta = bloco.querySelector(".tz-seta");
  const rotuloSeta = bloco.querySelector(".tz-rotulo-seta");
  const resultado = bloco.querySelector(".tz-resultado");
 
  function mostrarTexto(aberto) {
    resultado.hidden = !aberto;
    seta.setAttribute("aria-expanded", String(aberto));
    seta.title = aberto ? "Esconder transcrição" : "Mostrar transcrição";
    rotuloSeta.hidden = aberto;
  }
 
  seta.addEventListener("click", () => mostrarTexto(resultado.hidden));

  // ----- Nota interna: abre um editor para revisar; só salva ao confirmar -----
  const botaoNota = bloco.querySelector(".tz-nota");
  const editor = bloco.querySelector(".tz-nota-editor");
  const campoNota = editor.querySelector(".tz-nota-texto");
  const salvar = editor.querySelector(".tz-nota-salvar");
  const status = editor.querySelector(".tz-nota-status");
  const definirStatus = (texto, erro = false) => {
    status.textContent = texto;
    status.classList.toggle("tz-erro", erro);
  };

  botaoNota.addEventListener("click", () => {
    if (!editor.hidden) return campoNota.focus();
    campoNota.value = `Transcrição do áudio (automática):\n\n${resultado.textContent}`;
    definirStatus("");
    salvar.disabled = false;
    editor.hidden = false;
    campoNota.focus();
  });
  editor.querySelector(".tz-nota-cancelar").addEventListener("click", () => { editor.hidden = true; });
  // Não deixa os atalhos de teclado do Zendesk reagirem ao que é digitado aqui
  campoNota.addEventListener("keydown", e => e.stopPropagation());

  salvar.addEventListener("click", async () => {
    const texto = campoNota.value.trim();
    const ticket = ticketDaPagina();
    if (!texto) return definirStatus("A nota está vazia.", true);
    if (!ticket) return definirStatus("Não achei o número do ticket nesta página.", true);

    salvar.disabled = true;
    definirStatus("Salvando…");
    try {
      await adicionarNotaInterna(ticket, texto);
      editor.hidden = true;
      botaoNota.querySelector("svg").outerHTML = ICONE_CHECK;
      botaoNota.querySelector("span").textContent = "Nota adicionada";
      botaoNota.classList.add("tz-copiado");
      botaoNota.disabled = true;
    } catch (erro) {
      salvar.disabled = false;
      definirStatus("Não foi possível salvar: " + (erro.message || erro), true);
    }
  });

  const copiar = bloco.querySelector(".tz-copiar");
  const rotuloCopiar = copiar.querySelector("span");
  copiar.addEventListener("click", async () => {
    const ok = await copiarTexto(resultado.textContent);
    copiar.classList.toggle("tz-copiado", ok);
    copiar.querySelector("svg").outerHTML = ok ? ICONE_CHECK : ICONE_COPIAR;
    rotuloCopiar.textContent = ok ? "Copiado!" : "Não deu para copiar";
    clearTimeout(copiar._tzTimer);
    copiar._tzTimer = setTimeout(() => {
      copiar.classList.remove("tz-copiado");
      copiar.querySelector("svg").outerHTML = ICONE_COPIAR;
      rotuloCopiar.textContent = "Copiar";
    }, 2000);
  });

  botao.addEventListener("click", async () => {
    botao.disabled = true;
    botao.querySelector("svg").outerHTML = '<span class="tz-girando"></span>';
    rotuloBotao.textContent = "Transcrevendo...";
    resultado.classList.remove("tz-erro");
    copiar.hidden = true;
    botaoNota.hidden = true;
    editor.hidden = true;

    try {
      const arquivo = await (await fetch(audio.currentSrc || audio.src)).blob();
      const base64 = await blobParaBase64(arquivo);
      const resposta = await chrome.runtime.sendMessage({ tipo: "transcrever", audio: base64 });
      if (resposta?.erro) throw new Error(resposta.erro);
      resultado.textContent = resposta.texto || "(sem fala detectada)";
      copiar.hidden = !resposta.texto; // só aparece quando há texto de verdade
      botaoNota.hidden = !resposta.texto;
      // Transcrição nova pode virar uma nova nota
      botaoNota.disabled = false;
      botaoNota.classList.remove("tz-copiado");
      botaoNota.querySelector("svg").outerHTML = ICONE_NOTA;
      botaoNota.querySelector("span").textContent = "Nota interna";
    } catch (erro) {
      resultado.textContent = "Não foi possível transcrever: " + (erro.message || erro);
      resultado.classList.add("tz-erro");
    }
 
    bloco.querySelector(".tz-girando").outerHTML = ICONE_MIC;
    rotuloBotao.textContent = "Transcrever novamente";
    botao.disabled = false;
    seta.hidden = false;
    mostrarTexto(true);
  });
 
  inserirAbaixo(audio, bloco);
}

function procurarAudios() {
  document.querySelectorAll("audio").forEach(adicionarBotao);
}

// O Zendesk mexe na página o tempo todo: procura áudios no máximo a cada 0,5 s
let procuraAgendada = false;
new MutationObserver(() => {
  if (procuraAgendada) return;
  procuraAgendada = true;
  setTimeout(() => { procuraAgendada = false; procurarAudios(); }, 500);
}).observe(document.body, { childList: true, subtree: true });
procurarAudios();