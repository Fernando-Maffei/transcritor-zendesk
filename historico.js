// ===== Histórico de conexões do AnyDesk por ticket =====
// Roda junto com content.js e anydesk.js (mesmo contexto): usa temaEscuro(), adFormatar(),
// adCriarBotao() e ICONE_TELA de lá. Cada clique em "Conectar" é guardado no
// chrome.storage.local (só neste navegador) com o número do ticket aberto.
// Na página do ticket aparece um botão "AnyDesk" com as conexões só daquele ticket.

// Gravação/leitura ficam em historico-comum.js (usado também pelo painel)
const HIST_POSICAO = "tzHistoricoPosicao"; // onde o usuário arrastou o botão

function histTicketAtual() {
  const m = location.pathname.match(/\/agent\/tickets\/(\d+)/);
  return m ? m[1] : null;
}

// Chamado pelo adAbrir() a cada conexão
async function adRegistrarConexao(id, origem) {
  await histRegistrar({ id, origem, ticket: histTicketAtual() });
}

const HIST_ORIGEM = { texto: "do texto", imagem: "da imagem", historico: "da lista", painel: "do painel" };

// ---------- Visual ----------
// O botão "AnyDesk" fica na barra de ícones da resposta (ao lado do microfone). Sem ela
// (resposta fechada), vai para o cabeçalho do ticket; sem os dois, flutua no canto (dá para arrastar).

function histInjetarEstilos() {
  if (document.getElementById("tz-hist-estilos")) return;
  const style = document.createElement("style");
  style.id = "tz-hist-estilos";
  style.textContent = `
    .tz-hist {
      --tz-azul: #1f73b7; --tz-texto: #2f3941; --tz-suave: #68737d; --tz-borda: #d8dcde;
      --tz-fundo: #fff; --tz-linha: #f3f4f5;
      position: fixed; left: 72px; bottom: 72px; z-index: 50;
      font: 13px/18px system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: var(--tz-texto);
    }
    .tz-hist.tz-escuro {
      --tz-azul: #5293c7; --tz-texto: #e9ebed; --tz-suave: #a3abb2; --tz-borda: #49545c;
      --tz-fundo: #1f2a30; --tz-linha: rgba(255,255,255,.05);
    }
    .tz-hist [hidden] { display: none !important; }
    .tz-hist-pilula {
      display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px;
      border: 1px solid var(--tz-borda); border-radius: 14px; background: var(--tz-fundo);
      color: var(--tz-suave); cursor: grab; box-shadow: 0 2px 6px rgba(0,0,0,.15);
      font-family: inherit; font-size: 12px; font-weight: 600; line-height: 1; touch-action: none; user-select: none;
    }
    /* No cabeçalho: com cara de botão do Zendesk, do lado do "Avançar" */
    .tz-hist.tz-hist-topo { bottom: auto; }
    .tz-hist.tz-hist-topo .tz-hist-pilula {
      height: 32px; padding: 0 12px; border-radius: 4px; box-shadow: none; cursor: pointer; font-size: 13px;
      background: transparent;
    }
    /* Na barra da resposta: discreto, do tamanho dos ícones do Zendesk; a lista abre para cima */
    .tz-hist.tz-hist-resposta { bottom: auto; }
    .tz-hist.tz-hist-resposta .tz-hist-pilula {
      height: 28px; padding: 0 10px; border-radius: 4px; box-shadow: none; cursor: pointer; background: transparent;
    }
    .tz-hist-pilula:hover, .tz-hist-pilula[aria-expanded="true"] { color: var(--tz-azul); border-color: var(--tz-azul); }
    .tz-hist-pilula.tz-hist-tem { color: var(--tz-azul); }
    .tz-hist-contador {
      min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 8px;
      background: var(--tz-azul); color: #fff; font-size: 11px; line-height: 16px; text-align: center;
    }
    .tz-hist-painel {
      position: absolute; left: 0; bottom: calc(100% + 6px); width: 340px; max-height: 60vh;
      display: flex; flex-direction: column;
      border: 1px solid var(--tz-borda); border-radius: 6px; background: var(--tz-fundo);
      box-shadow: 0 6px 20px rgba(0,0,0,.25); overflow: hidden;
    }
    .tz-hist.tz-hist-abaixo .tz-hist-painel { bottom: auto; top: calc(100% + 6px); }
    .tz-hist.tz-hist-topo .tz-hist-painel { bottom: auto; top: calc(100% + 6px); left: auto; right: 0; }
    .tz-hist-cabecalho {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px 12px 8px; font-weight: 600; border-bottom: 1px solid var(--tz-borda);
    }
    .tz-hist-cabecalho small { font-weight: 400; color: var(--tz-suave); font-size: 12px; }
    .tz-hist-conteudo { overflow: auto; padding: 6px 0; }
    .tz-hist-lista { list-style: none; margin: 0; padding: 0; }
    .tz-hist-item { display: flex; align-items: center; gap: 8px; padding: 6px 12px; }
    .tz-hist-item:hover { background: var(--tz-linha); }
    .tz-hist-info { flex: 1; min-width: 0; }
    .tz-hist-numero { font-weight: 600; font-variant-numeric: tabular-nums; }
    .tz-hist-detalhe { font-size: 12px; color: var(--tz-suave); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tz-hist-vazio { padding: 8px 12px 10px; color: var(--tz-suave); font-size: 12px; }
    .tz-hist-x, .tz-hist-fechar {
      border: 0; background: transparent; color: var(--tz-suave); cursor: pointer; font: inherit;
    }
    .tz-hist-x, .tz-hist-fechar { font-size: 16px; line-height: 1; padding: 0 2px; }
    .tz-hist-x:hover, .tz-hist-fechar:hover { color: var(--tz-texto); }
    .tz-hist .tz-ad-botao { margin: 0; }
  `;
  document.head.appendChild(style);
}

let histRaiz = null;
let histPilula = null;
let histPainel = null;
let histTicketMostrado = null;
let histAncora = null;       // o botão "Avançar" (ou o cabeçalho) onde o nosso botão se encaixa

function histCriar() {
  histInjetarEstilos();
  histRaiz = document.createElement("div");
  histRaiz.className = "tz-hist";
  histRaiz.addEventListener("click", e => e.stopPropagation());

  histPilula = document.createElement("button");
  histPilula.type = "button";
  histPilula.className = "tz-hist-pilula";
  histPilula.setAttribute("aria-expanded", "false");

  histPainel = document.createElement("div");
  histPainel.className = "tz-hist-painel";
  histPainel.hidden = true;

  histRaiz.append(histPainel, histPilula);
  document.body.appendChild(histRaiz);

  histAtivarArrastar();
  document.addEventListener("click", e => { if (!histRaiz.contains(e.target)) histAbrir(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") histAbrir(false); });
  addEventListener("resize", histEncaixar);
  // Modais do Zendesk (visualizar imagem, macros...) entram direto no <body>: confere na hora
  new MutationObserver(histConferirModal).observe(document.body, { childList: true });
}

// Com um modal do Zendesk aberto, o botão some (senão fica por cima dele)
function histModalAberto() {
  for (const el of document.querySelectorAll('[aria-modal="true"], [role="dialog"], [role="alertdialog"]')) {
    if (el.closest(".tz-hist")) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
    // aria-modal = modal de verdade; role=dialog sozinho pode ser um painel fixo do Zendesk,
    // então só conta se ocupar boa parte da tela
    if (el.getAttribute("aria-modal") === "true" || r.width * r.height > innerWidth * innerHeight * 0.2) return true;
  }
  return false;
}

function histConferirModal() {
  if (!histRaiz) return false;
  const aberto = histModalAberto();
  histRaiz.style.visibility = aberto ? "hidden" : "";
  if (aberto && !histPainel.hidden) histAbrir(false);
  return aberto;
}

function histAbrir(aberto) {
  if (!histPainel) return;
  histPainel.hidden = !aberto;
  histPilula.setAttribute("aria-expanded", String(aberto));
  if (aberto) {
    histEncaixar();
    // Flutuando perto do topo da tela: o painel abre para baixo
    if (!histRaiz.classList.contains("tz-hist-topo") && !histRaiz.classList.contains("tz-hist-resposta")) {
      histRaiz.classList.toggle("tz-hist-abaixo", histRaiz.getBoundingClientRect().top < 320);
    }
    histRenderizar();
  }
}

// ---------- Lugar do botão: cabeçalho do ticket, à esquerda do "Avançar" ----------

function histVisivel(el) {
  if (!el?.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < 300;
}

// ---------- 1º lugar: barra de ícones da resposta (emoji, anexo, microfone...) ----------
// Acha o campo onde o agente escreve e, embaixo dele, a linha com mais botões só de ícone.
// O nosso botão fica logo à direita do último ícone dessa linha. Nada é inserido dentro do
// Zendesk: o botão flutua por cima, alinhado com a barra (assim o Zendesk não o apaga).
function histNaTela(el) {
  if (!el?.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== "hidden";
}

function histBotaoDeIcone(el) {
  if (el.closest(".tz-hist, .tz-transcritor, .tz-ad-imagem, .tz-ad-botao")) return false;
  if (!el.querySelector("svg") || el.textContent.trim().length > 2) return false;
  const r = el.getBoundingClientRect();
  return r.width >= 16 && r.width <= 48 && r.height >= 16 && r.height <= 48 && histNaTela(el);
}

function histAcharBarraResposta() {
  const editores = [...document.querySelectorAll('[contenteditable="true"], [role="textbox"][contenteditable]')]
    .filter(el => !el.closest(".tz-hist") && histNaTela(el) && el.getBoundingClientRect().width > 200)
    .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
  for (const editor of editores) {
    const e = editor.getBoundingClientRect();
    // Sobe a partir do campo até achar um bloco que tenha a barra de ícones embaixo do texto
    for (let caixa = editor.parentElement, nivel = 0; caixa && caixa !== document.body && nivel < 10; caixa = caixa.parentElement, nivel++) {
      const icones = [...caixa.querySelectorAll('button, [role="button"]')]
        .filter(b => histBotaoDeIcone(b) && b.getBoundingClientRect().top >= e.top + 4);
      if (icones.length < 3) continue;
      // Agrupa por linha (mesma altura na tela) e fica com a linha que tem mais ícones
      const linhas = new Map();
      for (const b of icones) {
        const r = b.getBoundingClientRect();
        const chave = Math.round((r.top + r.height / 2) / 10);
        linhas.set(chave, [...(linhas.get(chave) || []), b]);
      }
      const linha = [...linhas.values()].sort((a, b) => b.length - a.length)[0];
      if (linha.length < 3) continue;
      // Ícones encostados uns nos outros a partir da esquerda (o "Enviar" lá no fim não conta)
      linha.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      let ultimo = linha[0];
      for (const b of linha.slice(1)) {
        if (b.getBoundingClientRect().left - ultimo.getBoundingClientRect().right > 60) break;
        ultimo = b;
      }
      return { tipo: "resposta", aba: ultimo };
    }
  }
  return null;
}

// ---------- 2º lugar: cabeçalho do ticket ----------
// Âncora = a aba do ticket no cabeçalho (data-test-id="tabs-section-nav-item-ticket",
// com o texto "Aberto Ticket #N") e a faixa do cabeçalho onde ela está. O botão vai para
// o fim dessa faixa, à esquerda dos botões que houver lá (como o "Avançar").
let histUltimaBusca = 0;
function histAcharAncora() {
  if (histAncora?.tipo === "resposta" && histBotaoDeIcone(histAncora.aba) && Date.now() - histUltimaBusca < 5000) return histAncora;
  if (histAncora && !histAncora.tipo && histVisivel(histAncora.aba) && histAncora.faixa?.isConnected !== false &&
      Date.now() - histUltimaBusca < 5000) return histAncora;
  // Procurar varre a página: no máximo a cada 1,5 s
  // (enquanto espera, se o botão estava no cabeçalho, fica onde está: undefined = "não mexe")
  if (Date.now() - histUltimaBusca < 1500) return histAncora ? undefined : null;
  histUltimaBusca = Date.now();

  const resposta = histAcharBarraResposta();
  if (resposta) return (histAncora = resposta);

  const ticket = histTicketAtual();
  const aba = ticket && [...document.querySelectorAll('[data-test-id="tabs-section-nav-item-ticket"]')]
    .find(el => histVisivel(el) && el.textContent.includes(`#${ticket}`));
  // Sobe até a faixa mais larga que ainda é "uma linha" (altura < 90): a barra inteira do cabeçalho
  let faixa = null;
  for (let el = aba?.parentElement; el && el !== document.body; el = el.parentElement) {
    const r = el.getBoundingClientRect();
    if (r.height >= 90) break;
    if (r.width > innerWidth * 0.5) faixa = el;
  }
  if (faixa) return (histAncora = { aba, faixa });

  // Plano B: um botão "Avançar" visível em qualquer lugar do topo
  for (const b of document.querySelectorAll("button")) {
    if (b.closest(".tz-hist")) continue;
    if (/^\s*(Avançar|Próximo|Next)[\s→›>»]*$/i.test(b.textContent) && histVisivel(b)) {
      return (histAncora = { aba: b, faixa: null, botao: b });
    }
  }
  return (histAncora = null);
}

// Onde termina o espaço livre na faixa: antes do primeiro botão do lado direito
function histLimiteDireito(ancora) {
  if (ancora.botao) return ancora.botao.getBoundingClientRect().left - 12;
  const f = ancora.faixa.getBoundingClientRect();
  const aDireita = [...ancora.faixa.querySelectorAll("button, [role=button], a")]
    .filter(el => !el.closest(".tz-hist") && histVisivel(el))
    .map(el => el.getBoundingClientRect())
    .filter(r => r.left > f.left + f.width * 0.6);
  return aDireita.length ? Math.min(...aDireita.map(r => r.left)) - 12 : f.right - 16;
}

function histEncaixar() {
  if (!histRaiz || histRaiz.hidden) return;
  if (histConferirModal()) return;
  const ancora = histAcharAncora();
  if (ancora === undefined) return;
  histRaiz.classList.toggle("tz-hist-resposta", ancora?.tipo === "resposta");
  histRaiz.classList.toggle("tz-hist-topo", !!ancora && ancora.tipo !== "resposta");
  if (ancora?.tipo === "resposta") {
    const a = ancora.aba.getBoundingClientRect();
    const p = histPilula.getBoundingClientRect();
    histRaiz.style.bottom = "";
    histRaiz.style.left = `${Math.round(a.right + 10)}px`;
    histRaiz.style.top = `${Math.round(a.top + (a.height - p.height) / 2)}px`;
    return;
  }
  if (!ancora) {
    histRaiz.style.top = "";
    histPosicaoSalva();
    return;
  }
  const a = ancora.aba.getBoundingClientRect();
  const p = histPilula.getBoundingClientRect();
  // Nunca em cima da própria aba do ticket
  const limite = histLimiteDireito(ancora) - p.width;
  const left = ancora.botao ? Math.max(4, limite) : Math.max(a.right + 8, limite);
  histRaiz.style.bottom = "";
  histRaiz.style.left = `${Math.round(left)}px`;
  histRaiz.style.top = `${Math.round(a.top + (a.height - p.height) / 2)}px`;
}

// ---------- Modo flutuante (quando não há cabeçalho): arrastar e lembrar o lugar ----------

function histPosicaoSalva() {
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(HIST_POSICAO) || "null"); } catch {}
  histPosicionar(pos?.left ?? 72, pos?.bottom ?? 72);
}

function histAtivarArrastar() {
  let inicio = null;
  histPilula.addEventListener("pointerdown", e => {
    const r = histRaiz.getBoundingClientRect();
    inicio = { x: e.clientX, y: e.clientY, left: r.left, bottom: innerHeight - r.bottom, moveu: false };
    histPilula.setPointerCapture(e.pointerId);
  });
  histPilula.addEventListener("pointermove", e => {
    if (!inicio || histRaiz.classList.contains("tz-hist-topo") || histRaiz.classList.contains("tz-hist-resposta")) return; // encaixado não arrasta
    const dx = e.clientX - inicio.x, dy = e.clientY - inicio.y;
    if (!inicio.moveu && Math.hypot(dx, dy) < 5) return;
    inicio.moveu = true;
    histPosicionar(inicio.left + dx, inicio.bottom - dy);
  });
  histPilula.addEventListener("pointerup", () => {
    if (!inicio) return;
    const { moveu } = inicio;
    inicio = null;
    if (moveu) {
      try {
        localStorage.setItem(HIST_POSICAO, JSON.stringify({
          left: parseInt(histRaiz.style.left, 10), bottom: parseInt(histRaiz.style.bottom, 10)
        }));
      } catch {}
    } else {
      histAbrir(histPainel.hidden);
    }
  });
}

function histPosicionar(left, bottom) {
  left = Math.max(4, Math.min(innerWidth - 60, left));
  bottom = Math.max(4, Math.min(innerHeight - 32, bottom));
  histRaiz.style.left = `${Math.round(left)}px`;
  histRaiz.style.bottom = `${Math.round(bottom)}px`;
}

// ---------- Conteúdo ----------

function histItem(conexao, detalhe, ticket) {
  const li = document.createElement("li");
  li.className = "tz-hist-item";

  const info = document.createElement("div");
  info.className = "tz-hist-info";
  const numero = document.createElement("div");
  numero.className = "tz-hist-numero";
  numero.textContent = adFormatar(conexao.id);
  const linha = document.createElement("div");
  linha.className = "tz-hist-detalhe";
  linha.textContent = detalhe;
  linha.title = detalhe;
  info.append(numero, linha);

  li.append(info, adCriarBotao(conexao.id, histRaiz));

  const x = document.createElement("button");
  x.type = "button";
  x.className = "tz-hist-x";
  x.title = "Tirar da lista";
  x.textContent = "×";
  x.addEventListener("click", () => histRemover(ticket, conexao.id));
  li.append(x);
  return li;
}

function histVazio(texto) {
  const div = document.createElement("div");
  div.className = "tz-hist-vazio";
  div.textContent = texto;
  return div;
}

async function histRenderizar() {
  const ticket = histTicketAtual();
  await tzConfigPronta;
  if (!ticket || !tzConfig.botaoHistorico) {
    if (histRaiz) histRaiz.hidden = true;
    return;
  }
  if (!histRaiz) histCriar();
  histRaiz.hidden = false;
  histRaiz.classList.toggle("tz-escuro", temaEscuro(document.querySelector("main") || document.body));

  const doTicket = (await histLer())[ticket]?.conexoes || [];
  if (histTicketAtual() !== ticket) return; // trocou de ticket enquanto lia

  // Botão: contador das conexões deste ticket
  histPilula.classList.toggle("tz-hist-tem", doTicket.length > 0);
  histPilula.innerHTML = `${ICONE_TELA}<span>AnyDesk</span>`;
  histPilula.title = "Conexões do AnyDesk neste ticket";
  if (doTicket.length) {
    const contador = document.createElement("span");
    contador.className = "tz-hist-contador";
    contador.textContent = doTicket.length;
    histPilula.append(contador);
  }
  histTicketMostrado = ticket;
  histEncaixar();

  // Não redesenha o painel no meio de um clique em "Conectar" (perderia o "Conectando…")
  if (histPainel.hidden) return;
  if (histPainel.querySelector(".tz-ad-botao:disabled")) {
    setTimeout(histRenderizar, AD_INTERVALO_MS + 200);
    return;
  }

  const cabecalho = document.createElement("div");
  cabecalho.className = "tz-hist-cabecalho";
  const titulo = document.createElement("span");
  titulo.textContent = "Conexões AnyDesk ";
  const sub = document.createElement("small");
  sub.textContent = `· ticket #${ticket}`;
  titulo.append(sub);
  const fechar = document.createElement("button");
  fechar.type = "button";
  fechar.className = "tz-hist-fechar";
  fechar.title = "Fechar";
  fechar.textContent = "×";
  fechar.addEventListener("click", () => histAbrir(false));
  cabecalho.append(titulo, fechar);

  const conteudo = document.createElement("div");
  conteudo.className = "tz-hist-conteudo";
  if (doTicket.length) {
    const lista = document.createElement("ul");
    lista.className = "tz-hist-lista";
    for (const c of doTicket) {
      const vezes = c.vezes > 1 ? ` · ${c.vezes}×` : "";
      const origem = HIST_ORIGEM[c.origem] ? ` · ${HIST_ORIGEM[c.origem]}` : "";
      lista.append(histItem(c, `${histQuando(c.quando)}${vezes}${origem}`, ticket));
    }
    conteudo.append(lista);
  } else {
    conteudo.append(histVazio("Nenhuma conexão neste ticket ainda."));
  }

  histPainel.replaceChildren(cabecalho, conteudo);
}

// Um único relógio (1 s), parado quando a aba do Zendesk não está visível:
// - o Zendesk troca de ticket sem recarregar a página: confere o endereço;
// - o Zendesk redesenha o cabeçalho sem avisar: reencaixa o botão.
let histEndereco = "";
setInterval(() => {
  if (document.hidden) return;
  if (location.href !== histEndereco) {
    histEndereco = location.href;
    if (histTicketAtual() !== histTicketMostrado) { histAbrir(false); histAncora = null; }
    histRenderizar();
  } else {
    histEncaixar();
  }
}, 1000);

// Atualiza quando as conexões mudam (nesta aba ou em outra)
chrome.storage.onChanged.addListener((mudancas, area) => {
  if (area === "local" && (mudancas[HIST_CHAVE] || mudancas.tzConfig)) setTimeout(histRenderizar, 0);
});
