// ===== AnyDesk: botão "Conectar" ao lado de IDs no texto e nas imagens do ticket =====
console.info("[Transcritor] Módulo AnyDesk 0.23.0 carregado");
// Roda junto com content.js (mesmo contexto), então reaproveita temaEscuro() de lá.

// Palavras que indicam que um número de 9–10 dígitos é mesmo um ID do AnyDesk.
// O botão aparece se uma delas estiver por perto OU se a mensagem for só o número.
const AD_PALAVRAS = /any\s?desk|\bid\b|acess[oa]r?|remot[oa]|conex[aã]o|conect[ae]r?|c[oó]digo|mesa de trabalho|this desk|your address|seu endere[cç]o/i;

// 9 ou 10 dígitos seguidos, com ou sem espaço, ponto ou hífen entre eles
// (123 456 789, 1 234 567 890, 123456789...). Sequências maiores são ignoradas.
const AD_NUMERO = /(?<![\w.,\-])\d(?:[ .\-\u00a0]?\d){8,9}(?![\w]|[ .,\-\u00a0]?\d)/g;

// Formato agrupado como a própria tela do AnyDesk mostra: "123 456 789".
// Aceita o 1º grupo com 4 dígitos porque o OCR às vezes junta "1 234" em "1234".
const AD_AGRUPADO = /^\d{1,4}(?: \d{3}){2,3}$/;

const AD_IGNORAR = "script,style,noscript,textarea,input,select,button,.tz-transcritor,.tz-ad-botao,.tz-ad-imagem,.tz-hist";

const ICONE_TELA = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"
  stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="1.5" y="2.5" width="13" height="9" rx="1.5"/><path d="M5.5 14.5h5M8 11.5v3"/></svg>`;

function adInjetarEstilos() {
  if (document.getElementById("tz-ad-estilos")) return;
  const style = document.createElement("style");
  style.id = "tz-ad-estilos";
  style.textContent = `
    .tz-ad-botao, .tz-ad-imagem {
      --tz-azul: #1f73b7; --tz-azul-hover: #144a75; --tz-hover: rgba(31,115,183,.08);
      --tz-texto: #2f3941; --tz-suave: #68737d; --tz-borda: #d8dcde; --tz-fundo: #f8f9f9;
    }
    .tz-ad-botao.tz-escuro, .tz-ad-imagem.tz-escuro {
      --tz-azul: #5293c7; --tz-azul-hover: #9ec5e4; --tz-hover: rgba(82,147,199,.16);
      --tz-texto: #e9ebed; --tz-suave: #a3abb2; --tz-borda: #49545c; --tz-fundo: rgba(255,255,255,.04);
    }
    .tz-ad-botao {
      display: inline-flex; align-items: center; gap: 4px; vertical-align: middle;
      height: 22px; margin: 0 4px; padding: 0 8px; box-sizing: border-box;
      border: 1px solid var(--tz-azul); border-radius: 4px; background: transparent;
      color: var(--tz-azul); cursor: pointer; white-space: nowrap;
      font: 600 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      transition: background .1s, color .1s, border-color .1s;
    }
    .tz-ad-botao:hover { background: var(--tz-hover); color: var(--tz-azul-hover); border-color: var(--tz-azul-hover); }
    .tz-ad-botao:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(31,115,183,.35); }
    .tz-ad-botao:disabled { cursor: progress; opacity: .7; }
    .tz-ad-botao.tz-ad-copiar { border-color: transparent; color: var(--tz-suave); padding: 0 6px; }
    .tz-ad-botao.tz-ad-copiar:hover { border-color: var(--tz-borda); }
    .tz-ad-imagem {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px;
      flex-basis: 100%; width: fit-content; max-width: 100%; margin: 6px 0; padding: 6px 10px;
      border: 1px solid var(--tz-borda); border-radius: 4px; background: var(--tz-fundo); box-sizing: border-box;
      font: 13px/18px system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: var(--tz-suave);
    }
    .tz-ad-imagem strong { color: var(--tz-texto); font-weight: 600; font-variant-numeric: tabular-nums; }
    .tz-ad-imagem .tz-ad-botao { margin: 0; }
    .tz-ad-campo {
      width: 9.5em; height: 22px; padding: 0 6px; box-sizing: border-box;
      border: 1px solid var(--tz-borda); border-radius: 4px; background: transparent;
      color: var(--tz-texto); font: 600 13px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-variant-numeric: tabular-nums; letter-spacing: .02em;
    }
    .tz-ad-campo:focus { outline: none; border-color: var(--tz-azul); box-shadow: 0 0 0 2px rgba(31,115,183,.25); }
    .tz-ad-campo.tz-ad-invalido { border-color: #cc3340; }
    .tz-ad-outros { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: center; font-size: 12px; }
    .tz-ad-chip {
      height: 20px; padding: 0 6px; border: 1px dashed var(--tz-borda); border-radius: 10px;
      background: transparent; color: var(--tz-suave); cursor: pointer;
      font: 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; font-variant-numeric: tabular-nums;
    }
    .tz-ad-chip:hover { color: var(--tz-azul); border-color: var(--tz-azul); }
    .tz-ad-fechar { border: 0; background: transparent; color: var(--tz-suave); cursor: pointer; font-size: 16px; line-height: 1; padding: 0 2px; }
    .tz-ad-fechar:hover { color: var(--tz-texto); }
    .tz-ad-botao.tz-ad-flutuante {
      position: fixed; z-index: 2147483000; margin: 0; background: #fff;
      box-shadow: 0 1px 4px rgba(0,0,0,.25);
    }
    .tz-ad-botao.tz-ad-flutuante.tz-escuro { background: #1f2a30; }
    .tz-ad-botao.tz-ad-flutuante[hidden] { display: none; }
  `;
  document.head.appendChild(style);
}

// ---------- Utilidades ----------

function adFormatar(id) {
  // 123456789 → "123 456 789"; 1234567890 → "1 234 567 890"
  return id.replace(/\B(?=(\d{3})+$)/g, " ");
}

// Endereço que abre o AnyDesk. Cliente padrão: "anydesk:".
// Se a empresa usa um AnyDesk personalizado, troque pelo do seu cliente, por exemplo
// "anydesk-abc12345:" (personalizado) ou "anydesk:AnyDesk-abc12345_msi:" (MSI personalizado).
const AD_PROTOCOLO = "anydesk:";

function adMostrarEstado(botao, texto, ms = 2500, padrao = "Conectar") {
  if (!botao) return;
  const rotulo = botao.querySelector("span");
  rotulo.textContent = texto;
  clearTimeout(botao._tzTimer);
  botao._tzTimer = setTimeout(() => { rotulo.textContent = padrao; }, ms);
}

// Abre o AnyDesk no ID:
//  1) pelo conector do Windows (conector-anydesk\ConectorAnyDesk.exe, instalado com dois cliques),
//     que espera o AnyDesk estar pronto e tenta de novo se ele fechar com erro;
//  2) sem conector, pelo link "anydesk:<ID>" (na 1ª vez o Chrome pergunta "Abrir AnyDesk?":
//     marque "Sempre permitir"). O ID também é copiado, para colar se precisar.
//
// O AnyDesk fecha sozinho ("Error 1406") se receber IDs em sequência rápida, então o mesmo ID
// só pode ser pedido de novo depois de AD_INTERVALO_MS (em qualquer botão da página).
const AD_INTERVALO_MS = 8000;
const AD_PAUSA_MS = 3000; // entre IDs diferentes, só quando abre pelo link (o conector já faz fila)
const adUltimoClique = new Map(); // id → horário do último pedido
let adUltimaAbertura = 0;
let adSemConector = false;        // descoberto no 1º clique: não pergunta de novo nesta página

function adAbrirPeloLink(id) {
  const link = document.createElement("a");
  link.href = AD_PROTOCOLO + id;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function adAbrir(id, botao, origem) {
  if (botao?.disabled) return false;
  const agora = Date.now();
  if (agora - (adUltimoClique.get(id) || 0) < AD_INTERVALO_MS) {
    adMostrarEstado(botao, "Já está abrindo…");
    return false;
  }
  if (adSemConector && agora - adUltimaAbertura < AD_PAUSA_MS) {
    adMostrarEstado(botao, "Aguarde 3 s…");
    return false;
  }
  adUltimoClique.set(id, agora);
  adUltimaAbertura = agora;
  if (botao) {
    botao.disabled = true;
    botao.querySelector("span").textContent = "Abrindo…";
  }

  // Guarda na lista de conexões do ticket (historico.js)
  if (typeof adRegistrarConexao === "function") {
    origem ||= botao?.closest(".tz-hist") ? "historico" : botao?.closest(".tz-ad-imagem") ? "imagem" : "texto";
    adRegistrarConexao(id, origem).catch(erro => console.warn("[Transcritor] Histórico:", erro));
  }

  let estado = "Conectando…";
  let peloLink = adSemConector;
  if (!peloLink) {
    try {
      const r = await chrome.runtime.sendMessage({ tipo: "anydesk-conectar", id });
      if (r?.repetido) estado = "Já está abrindo…";
      else if (!r?.ok) throw new Error(r?.erro || "sem resposta");
    } catch (erro) {
      const texto = String(erro?.message || erro);
      if (/not found|Specified native|forbidden/i.test(texto)) adSemConector = true;
      else console.warn("[Transcritor] Conector do AnyDesk:", texto);
      peloLink = true;
    }
  }
  if (peloLink) {
    try { await navigator.clipboard.writeText(id); } catch { /* sem permissão */ }
    adAbrirPeloLink(id);
    estado = "Abrindo (ID copiado)";
  }
  if (botao) setTimeout(() => { botao.disabled = false; }, peloLink ? AD_INTERVALO_MS : 1500);
  adMostrarEstado(botao, estado, 4000);
  return true;
}

// O painel da extensão pede para abrir um ID por esta página (assim vale o "Sempre permitir"
// do Zendesk e a conexão entra na lista do ticket aberto)
chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  if (msg?.tipo !== "abrir-anydesk" || !/^\d{9,10}$/.test(msg.id || "")) return;
  adAbrir(msg.id, null, "painel").then(ok => responder({ ok }));
  return true;
});

// obterId (opcional): função que devolve o ID na hora do clique (campo editável)
function adCriarBotao(id, referencia, obterId) {
  adInjetarEstilos();
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "tz-ad-botao" + (temaEscuro(referencia) ? " tz-escuro" : "");
  botao.title = `Abrir o AnyDesk e conectar em ${adFormatar(id)}`;
  botao.innerHTML = `${ICONE_TELA}<span>Conectar</span>`;
  botao.addEventListener("click", e => {
    e.preventDefault();
    e.stopPropagation();
    const atual = obterId ? obterId() : id;
    if (!/^\d{9,10}$/.test(atual || "")) return adMostrarEstado(botao, "ID inválido");
    adAbrir(atual, botao);
  });
  return botao;
}

// Lista os IDs encontrados num texto. Cada item: { id, inicio, fim, agrupado }
function adEncontrarIds(texto) {
  const achados = [];
  for (const m of texto.matchAll(AD_NUMERO)) {
    const id = m[0].replace(/\D/g, "");
    if (id.length < 9 || id.length > 10) continue;
    achados.push({
      id,
      inicio: m.index,
      fim: m.index + m[0].length,
      agrupado: AD_AGRUPADO.test(m[0].replace(/\u00a0/g, " "))
    });
  }
  return achados;
}

// Texto do bloco em volta do número (a mensagem/parágrafo), sem pegar a página inteira
function adContexto(no) {
  let contexto = no.nodeValue;
  for (let el = no.parentElement; el && el !== document.body; el = el.parentElement) {
    const t = el.textContent;
    if (t.length > 800) break;
    contexto = t;
  }
  return contexto;
}

// ---------- IDs no texto ----------

const adTextosVistos = new WeakSet();

function adProcessarTexto(no) {
  if (adTextosVistos.has(no)) return;
  adTextosVistos.add(no);

  const pai = no.parentElement;
  // Nunca mexe no campo onde o agente escreve a resposta
  if (!pai || pai.isContentEditable || pai.closest('[contenteditable]:not([contenteditable="false"])')) return;
  if (pai.closest(AD_IGNORAR)) return;

  const achados = adEncontrarIds(no.nodeValue);
  if (!achados.length) return;
  // Mensagem que é só o número (ex.: "1489847760") também vale
  const sozinho = achados.length === 1 && /^[\s\d.\-\u00a0:]*$/.test(pai.textContent);
  if (!sozinho && !AD_PALAVRAS.test(adContexto(no))) return;

  // Do último para o primeiro: assim cortar o final do texto não muda as posições anteriores.
  // splitText mantém o nó original no lugar (só encurta), o que evita brigar com o Zendesk.
  for (const { id, fim } of achados.reverse()) {
    const resto = no.splitText(fim);
    adTextosVistos.add(resto);
    no.after(adCriarBotao(id, pai));
  }
}

function adVarrerTexto(raiz) {
  if (raiz.nodeType === Node.TEXT_NODE) return adProcessarTexto(raiz);
  if (raiz.nodeType !== Node.ELEMENT_NODE) return;

  const caminhante = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, {
    acceptNode: n => /\d{3}/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
  });
  const nos = [];
  while (caminhante.nextNode()) nos.push(caminhante.currentNode);
  nos.forEach(adProcessarTexto);
}

// ---------- IDs dentro de imagens (OCR) ----------

const adImagensVistas = new WeakSet();
const adImagensEsperando = new WeakSet();
const adResultadosOcr = new Map(); // endereço da imagem → Promise<lista de IDs>
let adFilaOcr = Promise.resolve(); // uma imagem por vez, para não travar a máquina

// Miniatura de anexo costuma ser um link para a imagem em tamanho real: preferimos ela.
function adEnderecoImagem(img) {
  const link = img.closest("a[href]");
  if (link && /\.(png|jpe?g|gif|webp|bmp)(\?|#|$)|[?&]name=[^&]+\.(png|jpe?g|gif|webp|bmp)|\/attachments\//i.test(link.href)) {
    return { url: link.href, doLink: true };
  }
  const url = img.currentSrc || img.src;
  return url ? { url, doLink: false } : null;
}

function adBlobParaDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(leitor.result);
    leitor.onerror = reject;
    leitor.readAsDataURL(blob);
  });
}

async function adImagemParaDataUrl(img, url) {
  try {
    const resposta = await fetch(url, { credentials: "include" });
    const blob = await resposta.blob();
    if (resposta.ok && blob.type.startsWith("image/") && blob.size < 20e6) return await adBlobParaDataUrl(blob);
  } catch { /* bloqueado por CORS: tenta pela extensão */ }

  try {
    const r = await chrome.runtime.sendMessage({ tipo: "baixar-imagem", url });
    if (r?.imagem?.startsWith("data:image/")) return r.imagem;
  } catch { /* tenta pelo canvas */ }

  // Plano B: desenha a imagem que já está na tela (falha se o servidor não liberar CORS)
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext("2d").drawImage(img, 0, 0);
  return canvas.toDataURL("image/png");
}

// Regras para imagens (modo automático; o "Ler ID" manual é mais solto):
// - o número precisa ter formato de ID do AnyDesk (adIdValido);
// - precisa de PROVA de que a imagem é do AnyDesk: uma palavra forte ("AnyDesk",
//   "Este dispositivo", "Seu endereço"...) OU o número em letra bem maior que o resto
//   (é assim que o ID aparece na janela do AnyDesk; número de tabela tem o tamanho do texto);
// - as leituras precisam CONCORDAR: o mesmo número em 2 das 3 leituras, ou o recorte
//   ampliado com confiança alta. Foto borrada dá leituras diferentes e é descartada;
// - datas e horas (15/10/2026, 14:30) nunca viram pedaço de ID;
// - imagem com mais de AD_OCR_LIMITE candidatos é tela qualquer (tabela, relatório): ignora;
// - fica só UM ID: o escrito com a letra maior.
const AD_OCR_LIMITE = 3;
const AD_OCR_CONFIANCA_MIN = 40;
const AD_OCR_FOCO_CONFIANTE = 75;   // recorte ampliado sozinho basta a partir desta confiança
const AD_OCR_DESTAQUE = 1.6;        // "letra bem maior": altura ≥ 1,6 × a altura típica do texto

// Palavras que só aparecem em tela do AnyDesk (para imagem; "id", "acesso" etc. são fracas demais:
// o OCR de foto borrada inventa essas palavras)
const AD_PALAVRAS_FORTES = /any\s?desk|este dispositivo|this desk|seu endere[cç]o|your address|endere[cç]o remoto|remote address/i;

// ID do AnyDesk: 9 dígitos sem começar com 0, ou 10 dígitos começando com 1
// (os de 10 dígitos são "1 234 567 890"; nenhum ID começa com 0)
function adIdValido(id) {
  return /^[1-9]\d{8}$/.test(id) || /^1\d{9}$/.test(id);
}

// Letras que o OCR confunde com números. Só são trocadas dentro de "palavras" que já
// são quase só números ("48S 2l9 3O5" → "485 219 305"); palavras de verdade ficam.
const AD_PARECIDOS = { O: "0", o: "0", Q: "0", D: "0", I: "1", i: "1", l: "1", "|": "1", S: "5", s: "5", B: "8", Z: "2", z: "2", g: "9", q: "9" };
function adCorrigirDigitos(texto) {
  return texto.replace(/[0-9OoQDIil|SsBZzgq]{3,}/g, palavra => {
    const digitos = palavra.replace(/\D/g, "").length;
    if (digitos < Math.ceil(palavra.length * 0.6)) return palavra;
    return palavra.replace(/\D/g, c => AD_PARECIDOS[c] || c);
  });
}

// Tira datas e horas antes de procurar o ID: "22/09/2026 149 65" virava "202614965"
function adSemDatas(texto) {
  return texto
    .replace(/\b\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}\b/g, " | ")   // 15/10/2026, 15.10.26, 15-10-2026
    .replace(/\b\d{4}[\/.\-]\d{1,2}[\/.\-]\d{1,2}\b/g, " | ")     // 2026-10-15
    .replace(/\b\d{1,2}\/\d{1,2}\b/g, " | ")                       // 15/10
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " | ");              // 14:30, 14:30:05
}

// O OCR erra os espaços ("485279 365", "1 485279365 5"). Em vez de exigir o
// formato exato, testa cada trecho de 9–10 dígitos da linha e dá nota pela cara
// de ID: grupos de 3 dígitos como o AnyDesk mostra ("485 279 365").
// Devolve o melhor ID da linha: { id, nota } ou null.
function adMelhorIdDaLinha(textoOriginal, temPalavra) {
  const texto = adSemDatas(adCorrigirDigitos(textoOriginal)).replace(/[ \t .\-]+/g, " ");
  const achados = new Map(); // id → nota
  // Não começa colado em "/", ":" ou "," (pedaço de data, hora ou valor)
  // (nem no meio de um número: senão "1234" depois de "/" viraria "234")
  for (const [trecho] of texto.matchAll(/(?<![\/:,]\s?|\d)\d+(?: \d+)*/g)) {
    const grupos = trecho.split(" ");
    for (let i = 0; i < grupos.length; i++) {
      let digitos = "";
      for (let j = i; j < grupos.length; j++) {
        digitos += grupos[j];
        if (digitos.length > 10) break;
        if (digitos.length < 9) continue;
        const sub = grupos.slice(i, j + 1);
        const alinhado = sub.length > 1 && sub.slice(1).every(g => g.length % 3 === 0) && sub[0].length <= 6;
        if (!alinhado && !temPalavra) continue;
        const nota = sub.filter(g => g.length === 3).length * 2 + (alinhado ? 1 : 0);
        achados.set(digitos, Math.max(achados.get(digitos) ?? 0, nota));
      }
    }
  }
  // Se um ID está dentro de outro ("485279365" em "1485279365"), fica o de nota maior;
  // empate fica o mais longo (IDs de 10 dígitos aparecem como "1 234 567 890").
  let melhor = null;
  for (const [id, nota] of achados) {
    if (!melhor || nota > melhor.nota || (nota === melhor.nota && id.length > melhor.id.length)) melhor = { id, nota };
  }
  return melhor;
}

function adMesmaLinha(a, b) {
  if (!a || !b) return false;
  const altura = Math.min(a.y1 - a.y0, b.y1 - b.y0);
  const vertical = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const horizontal = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  return vertical > altura * 0.5 && horizontal > 0;
}

// Altura típica do texto da imagem (mediana das linhas lidas com confiança)
function adAlturaTipica(linhas) {
  const alturas = linhas
    .filter(l => l.passe === "texto" && (l.confianca ?? 0) >= 50 && l.altura > 0)
    .map(l => l.altura)
    .sort((a, b) => a - b);
  return alturas.length >= 3 ? alturas[Math.floor(alturas.length / 2)] : 0;
}

// A imagem é lida 3 vezes (texto, só números e recorte ampliado de cada linha).
// Cada leitura de uma mesma linha da imagem é um "voto": vence o número em que mais
// leituras concordam (pesando a confiança). O recorte ampliado vale mais.
// relaxado = pedido manual ("Ler ID"): aceita qualquer número de 9–10 dígitos, com
// confiança menor e sem as provas; devolve até 5, o mais provável primeiro.
// detalhar = devolve também o motivo de cada candidato (para o console)
function adIdsDoOcr(linhas, { relaxado = false, detalhar = false } = {}) {
  const confiancaMin = relaxado ? 20 : AD_OCR_CONFIANCA_MIN;
  const palavraForte = linhas.some(l => (l.confianca ?? 70) >= 50 && AD_PALAVRAS_FORTES.test(l.texto));
  const grupos = []; // { caixa, altura, votos: Map id → { peso, passes:Set, focoConf } }

  for (const linha of linhas) {
    if (linha.confianca !== undefined && linha.confianca < confiancaMin) continue;
    // Junta todo número de 9–10 dígitos como voto (a leitura "só números" costuma vir sem
    // espaços). Quem barra o que não é ID são as provas abaixo: formato, AnyDesk e concordância.
    const achado = adMelhorIdDaLinha(linha.texto, true);
    if (!achado) continue;

    const peso = (linha.passe === "foco" ? 1.6 : 1) * ((linha.confianca ?? 70) / 100) * (1 + achado.nota / 4);
    let grupo = linha.caixa && grupos.find(g => adMesmaLinha(g.caixa, linha.caixa));
    if (!grupo) {
      grupo = { caixa: linha.caixa, altura: 0, votos: new Map() };
      grupos.push(grupo);
    }
    grupo.altura = Math.max(grupo.altura, linha.altura || 0);
    const voto = grupo.votos.get(achado.id) || { peso: 0, passes: new Set(), focoConf: 0 };
    voto.peso += peso;
    voto.passes.add(linha.passe || "?");
    if (linha.passe === "foco") voto.focoConf = Math.max(voto.focoConf, linha.confianca ?? 0);
    grupo.votos.set(achado.id, voto);
  }

  const tipica = adAlturaTipica(linhas);
  const candidatos = grupos.map(g => {
    const [id, voto] = [...g.votos].sort((a, b) => b[1].peso - a[1].peso)[0];
    const destaque = tipica > 0 && g.altura >= tipica * AD_OCR_DESTAQUE;
    const concorda = voto.passes.size >= 2 || voto.focoConf >= AD_OCR_FOCO_CONFIANTE;
    const motivos = [];
    if (!adIdValido(id)) motivos.push("formato");
    if (!palavraForte && !destaque) motivos.push("sem prova de AnyDesk");
    if (!concorda) motivos.push("leituras não concordam");
    return { id, peso: voto.peso, altura: g.altura, aceito: motivos.length === 0, motivos };
  });

  // Linhas diferentes que deram o mesmo número contam uma vez só (fica a de letra maior)
  const unicos = new Map();
  for (const c of candidatos) {
    const antes = unicos.get(c.id);
    if (!antes) unicos.set(c.id, { ...c });
    else {
      if (c.altura > antes.altura) antes.altura = c.altura;
      antes.peso += c.peso;
      antes.aceito ||= c.aceito;
    }
  }
  const todos = [...unicos.values()].sort((a, b) => b.altura - a.altura || b.peso - a.peso);

  if (relaxado) {
    // Manual: formato válido primeiro, mas mostra todos
    return todos.sort((a, b) => adIdValido(b.id) - adIdValido(a.id)).slice(0, 5).map(v => v.id);
  }
  const aceitos = todos.filter(c => c.aceito);
  const ids = aceitos.length === 0 || aceitos.length > AD_OCR_LIMITE ? [] : [aceitos[0].id];
  if (detalhar) return { ids, candidatos: todos, palavraForte, alturaTipica: tipica };
  return ids;
}

// ---------- Cache do OCR ----------
// O resultado de cada imagem fica guardado no chrome.storage.local, identificado pelo
// CONTEÚDO da imagem (SHA-256), não pelo endereço: os links de anexo do Zendesk mudam,
// mas a mesma imagem dá o mesmo código. Reabrir o ticket (ou a mesma imagem em outro
// ticket) não roda o OCR de novo.
// Trocar AD_CACHE_VERSAO quando mudar o jeito de ler (offscreen.js) invalida o cache antigo.
const AD_CACHE_PREFIXO = "tzOcr:";
const AD_CACHE_VERSAO = "v2"; // v2: leitura extra de texto colorido (ID em vermelho)
const AD_CACHE_MAX = 150;          // imagens guardadas (as menos usadas saem primeiro)
const AD_CACHE_DIAS = 30;          // depois disso a imagem é lida de novo
let adCacheGravacoes = 0;

async function adHashImagem(dataUrl) {
  const bytes = new TextEncoder().encode(dataUrl);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function adCacheLer(chave) {
  try {
    const item = (await chrome.storage.local.get(chave))[chave];
    if (!item || Date.now() - item.criado > AD_CACHE_DIAS * 864e5) return null;
    // Marca o uso (para a limpeza tirar primeiro as que ninguém abre); não precisa esperar
    chrome.storage.local.set({ [chave]: { ...item, usado: Date.now() } }).catch(() => {});
    return item.linhas;
  } catch {
    return null;
  }
}

async function adCacheGravar(chave, linhas) {
  // Guarda só o que interessa para achar IDs: linhas com número ou com palavra-chave
  const uteis = linhas
    .filter(l => /\d/.test(l.texto) || AD_PALAVRAS.test(l.texto))
    .map(({ texto, passe, confianca, altura, caixa }) => ({
      texto, passe, confianca: confianca == null ? undefined : Math.round(confianca), altura,
      caixa: caixa && Object.fromEntries(Object.entries(caixa).map(([k, v]) => [k, Math.round(v)]))
    }));
  try {
    const agora = Date.now();
    await chrome.storage.local.set({ [chave]: { linhas: uteis, criado: agora, usado: agora } });
    if (++adCacheGravacoes % 20 === 1) adCacheLimpar(); // de vez em quando
  } catch (erro) {
    console.warn("[Transcritor] Cache do OCR:", erro);
    adCacheLimpar(true);
  }
}

// Tira versões antigas, vencidas e o excesso (as menos usadas primeiro)
async function adCacheLimpar(apertado = false) {
  try {
    const tudo = await chrome.storage.local.get(null);
    const atual = AD_CACHE_PREFIXO + AD_CACHE_VERSAO + ":";
    const remover = [];
    const validos = [];
    for (const [chave, item] of Object.entries(tudo)) {
      if (!chave.startsWith(AD_CACHE_PREFIXO)) continue;
      if (!chave.startsWith(atual) || Date.now() - (item?.criado || 0) > AD_CACHE_DIAS * 864e5) remover.push(chave);
      else validos.push([chave, item.usado || 0]);
    }
    const limite = apertado ? Math.floor(AD_CACHE_MAX / 2) : AD_CACHE_MAX;
    validos.sort((a, b) => b[1] - a[1]).slice(limite).forEach(([chave]) => remover.push(chave));
    if (remover.length) await chrome.storage.local.remove(remover);
  } catch { /* limpeza é só manutenção */ }
}

async function adLerImagem(img, url) {
  const imagem = await adImagemParaDataUrl(img, url);
  const hash = await adHashImagem(imagem);
  const chave = `${AD_CACHE_PREFIXO}${AD_CACHE_VERSAO}:${hash}`;

  let linhas = await adCacheLer(chave);
  const doCache = !!linhas;
  if (!linhas) {
    const resposta = await chrome.runtime.sendMessage({ tipo: "ocr", imagem });
    if (resposta?.erro) throw new Error(resposta.erro);
    linhas = resposta?.linhas || [];
    await adCacheGravar(chave, linhas);
  }

  const { ids, candidatos, palavraForte, alturaTipica } = adIdsDoOcr(linhas, { detalhar: true });
  console.info(doCache ? "[Transcritor] OCR (do cache):" : "[Transcritor] OCR leu:",
    linhas.filter(l => /\d{3}/.test(l.texto)).map(l => `[${l.passe}] ${l.texto} (${l.altura}px, ${Math.round(l.confianca)}%)`),
    "→ ID:", ids[0] || "nenhum",
    "| candidatos:", candidatos.map(c => `${c.id} ${c.aceito ? "ok" : "(" + c.motivos.join(", ") + ")"}`),
    `| palavra AnyDesk: ${palavraForte ? "sim" : "não"} | letra típica: ${alturaTipica}px`,
    url.slice(0, 120));
  // "Não é ID" fica guardado só pelo conteúdo da imagem: vale mesmo quando o cache muda de versão
  return { ids, linhas, chave: hash };
}

// Bloco embaixo da imagem com o ID num campo EDITÁVEL: se o OCR errou um dígito, dá
// para corrigir antes de conectar. Os outros números lidos aparecem como sugestões.
// manual = veio do botão "Ler ID" (aceita lista vazia e mostra o campo para digitar).
// ---------- "Não é ID": imagens em que o achado automático estava errado ----------
// Guardadas pelo mesmo código de conteúdo do cache do OCR, então valem até em outro ticket.
const AD_REJEITADOS = "tzOcrRejeitados";
const AD_REJEITADOS_MAX = 200;

async function adRejeitadas() {
  try {
    const lista = (await chrome.storage.local.get(AD_REJEITADOS))[AD_REJEITADOS] || {};
    // Marcações antigas eram guardadas como "tzOcr:v1:<código>"; hoje é só o código
    return Object.fromEntries(Object.entries(lista).map(([k, v]) => [k.replace(/^tzOcr:v\d+:/, ""), v]));
  } catch { return {}; }
}

async function adRejeitar(chave, id) {
  const lista = await adRejeitadas();
  lista[chave] = { quando: Date.now(), id };
  const ordenadas = Object.entries(lista).sort((a, b) => b[1].quando - a[1].quando).slice(0, AD_REJEITADOS_MAX);
  try { await chrome.storage.local.set({ [AD_REJEITADOS]: Object.fromEntries(ordenadas) }); } catch {}
  console.info("[Transcritor] Marcado como 'Não é ID':", id);
}

function adMostrarNaImagem(img, ids, { manual = false, chave = null } = {}) {
  const ancora = img.closest("a[href]") || img;
  const existente = ancora.nextElementSibling?.classList.contains("tz-ad-imagem") ? ancora.nextElementSibling : null;
  if (existente && !manual) return;
  existente?.remove();

  adInjetarEstilos();
  const bloco = document.createElement("div");
  bloco.className = "tz-ad-imagem" + (temaEscuro(ancora) ? " tz-escuro" : "");
  // Clique dentro do bloco não pode abrir o visualizador de imagem do Zendesk
  bloco.addEventListener("click", e => e.stopPropagation());

  const rotulo = document.createElement("span");
  rotulo.textContent = ids.length
    ? (manual ? "ID lido na imagem (confira):" : "ID do AnyDesk na imagem:")
    : "Não consegui ler um ID. Digite:";

  const campo = document.createElement("input");
  campo.type = "text";
  campo.inputMode = "numeric";
  campo.autocomplete = "off";
  campo.spellcheck = false;
  campo.className = "tz-ad-campo";
  campo.placeholder = "123 456 789";
  campo.value = ids[0] ? adFormatar(ids[0]) : "";
  campo.title = "Clique para corrigir o número, se o OCR errou";
  const lerCampo = () => campo.value.replace(/\D/g, "");
  const validar = () => campo.classList.toggle("tz-ad-invalido", campo.value !== "" && !/^\d{9,10}$/.test(lerCampo()));
  campo.addEventListener("input", validar);

  const conectar = adCriarBotao(ids[0] || "", ancora, lerCampo);
  campo.addEventListener("keydown", e => {
    e.stopPropagation(); // não dispara atalhos de teclado do Zendesk
    if (e.key === "Enter") { e.preventDefault(); conectar.click(); }
  });
  campo.addEventListener("blur", () => { if (/^\d{9,10}$/.test(lerCampo())) campo.value = adFormatar(lerCampo()); });

  const copiar = document.createElement("button");
  copiar.type = "button";
  copiar.className = conectar.className + " tz-ad-copiar";
  copiar.title = "Copiar o ID";
  copiar.innerHTML = "<span>Copiar</span>";
  copiar.addEventListener("click", async () => {
    const id = lerCampo();
    if (!/^\d{9,10}$/.test(id)) return adMostrarEstado(copiar, "ID inválido", 2000, "Copiar");
    try {
      await navigator.clipboard.writeText(id);
      adMostrarEstado(copiar, "Copiado!", 2000, "Copiar");
    } catch { adMostrarEstado(copiar, "Sem permissão", 2000, "Copiar"); }
  });

  bloco.append(rotulo, campo, conectar, copiar);

  // Achado automático errado: "Não é ID" esconde e lembra desta imagem (pelo conteúdo)
  if (!manual && chave) {
    const naoE = document.createElement("button");
    naoE.type = "button";
    naoE.className = conectar.className + " tz-ad-copiar";
    naoE.title = "Esta imagem não tem ID do AnyDesk: esconder e não mostrar de novo";
    naoE.innerHTML = "<span>Não é ID</span>";
    naoE.addEventListener("click", async () => {
      bloco.remove();
      await adRejeitar(chave, ids[0]);
    });
    bloco.append(naoE);
  }

  if (ids.length > 1) {
    const outros = document.createElement("span");
    outros.className = "tz-ad-outros";
    outros.append("Outros:");
    for (const id of ids.slice(1)) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "tz-ad-chip";
      chip.textContent = adFormatar(id);
      chip.title = "Usar este número";
      chip.addEventListener("click", () => { campo.value = adFormatar(id); validar(); campo.focus(); });
      outros.append(chip);
    }
    bloco.append(outros);
  }

  if (manual) {
    const fechar = document.createElement("button");
    fechar.type = "button";
    fechar.className = "tz-ad-fechar";
    fechar.title = "Fechar";
    fechar.textContent = "×";
    fechar.addEventListener("click", () => bloco.remove());
    bloco.append(fechar);
  }

  ancora.after(bloco);
  if (manual && !ids.length) campo.focus();
}

// Lê a imagem (usa a fila e o resultado guardado: a mesma imagem não é lida duas vezes)
function adResultadoDaImagem(img, url) {
  if (!adResultadosOcr.has(url)) {
    const tarefa = adFilaOcr.then(() => adLerImagem(img, url));
    adFilaOcr = tarefa.catch(() => {});
    adResultadosOcr.set(url, tarefa.catch(erro => {
      console.warn("[Transcritor] Não foi possível ler a imagem:", url, erro);
      return { ids: [], linhas: [], erro };
    }));
  }
  return adResultadosOcr.get(url);
}

// ---------- Botão "Ler ID" (aparece ao passar o mouse numa imagem sem ID) ----------

let adFlutuante = null;
let adFlutuanteImg = null;
let adFlutuanteTimer = null;

function adImagemTemBloco(img) {
  const ancora = img.closest("a[href]") || img;
  return ancora.nextElementSibling?.classList.contains("tz-ad-imagem");
}

function adCriarFlutuante() {
  adInjetarEstilos();
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "tz-ad-botao tz-ad-flutuante";
  botao.hidden = true;
  botao.innerHTML = `${ICONE_TELA}<span>Ler ID</span>`;
  botao.title = "Procurar o ID do AnyDesk nesta imagem (e digitar se não achar)";
  botao.addEventListener("mouseenter", () => clearTimeout(adFlutuanteTimer));
  botao.addEventListener("mouseleave", adEsconderFlutuanteDepois);
  botao.addEventListener("click", async e => {
    e.preventDefault();
    e.stopPropagation();
    const img = adFlutuanteImg;
    const origem = img && adEnderecoImagem(img);
    if (!origem || botao.disabled) return;
    botao.disabled = true;
    botao.querySelector("span").textContent = "Lendo…";
    try {
      const { linhas = [] } = await adResultadoDaImagem(img, origem.url);
      const ids = adIdsDoOcr(linhas, { relaxado: true });
      console.info("[Transcritor] Ler ID (manual):", ids.length ? ids : "nenhum");
      if (img.isConnected) adMostrarNaImagem(img, ids, { manual: true });
    } finally {
      botao.disabled = false;
      botao.querySelector("span").textContent = "Ler ID";
      adEsconderFlutuante();
    }
  });
  document.body.appendChild(botao);
  // Rolou a página: o botão fixo ficaria fora do lugar
  addEventListener("scroll", () => { if (!botao.disabled) adEsconderFlutuante(); }, true);
  return botao;
}

function adMostrarFlutuante(img) {
  if (adImagemTemBloco(img)) return;
  adFlutuante ||= adCriarFlutuante();
  if (adFlutuante.disabled) return; // ainda lendo outra imagem
  clearTimeout(adFlutuanteTimer);
  adFlutuanteImg = img;
  const r = img.getBoundingClientRect();
  adFlutuante.classList.toggle("tz-escuro", temaEscuro(img));
  adFlutuante.hidden = false;
  const largura = adFlutuante.offsetWidth || 80;
  adFlutuante.style.top = `${Math.max(4, r.top + 6)}px`;
  adFlutuante.style.left = `${Math.max(4, r.right - largura - 6)}px`;
}

function adEsconderFlutuante() {
  if (adFlutuante && !adFlutuante.disabled) adFlutuante.hidden = true;
}

function adEsconderFlutuanteDepois() {
  clearTimeout(adFlutuanteTimer);
  adFlutuanteTimer = setTimeout(adEsconderFlutuante, 250);
}

function adAtivarLeituraManual(img) {
  img.addEventListener("mouseenter", () => adMostrarFlutuante(img));
  img.addEventListener("mouseleave", adEsconderFlutuanteDepois);
}

function adVerificarImagem(img) {
  if (adImagensVistas.has(img) || img.closest(AD_IGNORAR)) return;

  if (!img.complete || !img.naturalWidth) {
    if (!adImagensEsperando.has(img)) {
      adImagensEsperando.add(img);
      img.addEventListener("load", () => adVerificarImagem(img), { once: true });
    }
    return;
  }
  adImagensVistas.add(img);

  const origem = adEnderecoImagem(img);
  if (!origem) return;

  // Ignora ícones e avatares
  const tela = img.getBoundingClientRect();
  if (tela.width < 40 || tela.height < 24) return;
  if (!origem.doLink && (img.naturalWidth * img.naturalHeight < 8000 || img.naturalHeight < 30)) return;

  // O botão "Ler ID" fica disponível desde já (se o automático achar o ID, ele nem aparece)
  adAtivarLeituraManual(img);

  tzConfigPronta.then(() => {
    if (!tzConfig.ocrAutomatico) return; // desligado no painel: só lê quando clicar em "Ler ID"
    adResultadoDaImagem(img, origem.url).then(async ({ ids, chave }) => {
      if (!ids.length || !img.isConnected) return;
      if (chave && (await adRejeitadas())[chave]) return; // você marcou "Não é ID" nesta imagem
      adMostrarNaImagem(img, ids, { chave });
    });
  });
}

// ---------- Observação da página ----------

let adPendentes = new Set();
let adAgendado = false;

function adProcessarPendentes() {
  adAgendado = false;
  const raizes = adPendentes;
  adPendentes = new Set();
  for (const raiz of raizes) {
    if (!raiz.isConnected) continue;
    adVarrerTexto(raiz);
    if (raiz.nodeType === Node.ELEMENT_NODE) {
      if (raiz.tagName === "IMG") adVerificarImagem(raiz);
      raiz.querySelectorAll?.("img").forEach(adVerificarImagem);
    }
  }
}

function adAgendar(no) {
  adPendentes.add(no);
  if (!adAgendado) {
    adAgendado = true;
    setTimeout(adProcessarPendentes, 400);
  }
}

// Só nós adicionados: se observássemos mudança de texto, o próprio splitText
// dispararia uma nova varredura e duplicaria o botão.
new MutationObserver(mudancas => {
  for (const m of mudancas) {
    m.addedNodes.forEach(n => {
      if (n.nodeType === Node.ELEMENT_NODE && n.matches(".tz-ad-botao, .tz-ad-imagem")) return;
      adAgendar(n);
    });
  }
}).observe(document.body, { childList: true, subtree: true });

adAgendar(document.body);
