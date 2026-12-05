// Painel que abre ao clicar no ícone da extensão
const CONFIG_PADRAO = { ocrAutomatico: true, botaoHistorico: true };

const $ = id => document.getElementById(id);
const formatar = id => id.replace(/\B(?=(\d{3})+$)/g, " ");

$("versao").textContent = "versão " + chrome.runtime.getManifest().version;

// ---------- Conectar digitando o ID ----------

const campo = $("campo-id");
const aviso = $("aviso-conectar");

function mostrarAviso(texto, tipo = "") {
  aviso.textContent = texto;
  aviso.className = "aviso" + (tipo ? " " + tipo : "");
}

campo.addEventListener("input", () => {
  const d = campo.value.replace(/\D/g, "");
  campo.classList.toggle("invalido", campo.value.trim() !== "" && !/^\d{9,10}$/.test(d));
});

// Com uma aba do Zendesk na frente, quem abre o AnyDesk é a página (vale o "Sempre permitir"
// do Zendesk e, se for um ticket, a conexão entra na lista dele)
let abaAtiva = null;
let ticketAtivo = null;
(async () => {
  try {
    [abaAtiva] = await chrome.tabs.query({ active: true, currentWindow: true });
    ticketAtivo = abaAtiva?.url?.match(/^https:\/\/[\w-]+\.zendesk\.com\/agent\/tickets\/(\d+)/)?.[1] || null;
  } catch { /* sem acesso à aba */ }
  $("destino").textContent = ticketAtivo ? `Fica salvo no ticket #${ticketAtivo}.` : "";
})();

async function conectar(id, botao) {
  if (!/^\d{9,10}$/.test(id)) return mostrarAviso("O ID do AnyDesk tem 9 ou 10 números.", "erro");
  botao.disabled = true;
  setTimeout(() => { botao.disabled = false; }, 3000);
  try { await navigator.clipboard.writeText(id); } catch {}

  // 1) Zendesk na frente: a página abre (conector ou link) e guarda no ticket
  let r = null;
  if (/^https:\/\/[\w-]+\.zendesk\.com\//.test(abaAtiva?.url || "")) {
    r = await chrome.tabs.sendMessage(abaAtiva.id, { tipo: "abrir-anydesk", id }).catch(() => null);
  }
  if (r) {
    if (!r.ok) return mostrarAviso("Espere uns segundos: o AnyDesk ainda está abrindo esse ID.", "erro");
    return mostrarAviso(`Abrindo o AnyDesk em ${formatar(id)}…`, "ok");
  }
  // 2) Sem Zendesk na frente: conector direto, ou o link se ele não estiver instalado
  const n = await chrome.runtime.sendMessage({ tipo: "anydesk-conectar", id }).catch(e => ({ erro: String(e) }));
  if (n?.ok) return mostrarAviso(`Abrindo o AnyDesk em ${formatar(id)}…`, "ok");
  const link = document.createElement("a");
  link.href = "anydesk:" + id;
  link.click();
  mostrarAviso(`Abrindo o AnyDesk em ${formatar(id)}… (ID copiado)`, "ok");
}

// ---------- Situação do conector ----------

(async () => {
  const bolinha = $("bolinha"), titulo = $("status-titulo"), detalhe = $("status-detalhe");
  const r = await chrome.runtime.sendMessage({ tipo: "anydesk-ping" }).catch(e => ({ erro: String(e) }));
  if (r?.ok) {
    bolinha.className = "bolinha ok";
    titulo.textContent = "Instalado e funcionando";
    detalhe.textContent = r.exe;
  } else if (r && !r.erro) {
    bolinha.className = "bolinha alerta";
    titulo.textContent = "Instalado, mas o AnyDesk não foi encontrado";
    detalhe.textContent = "Crie conector-anydesk\\caminho-anydesk.txt com o caminho do AnyDesk.exe.";
  } else {
    bolinha.className = "bolinha erro";
    const semConector = /not found|Specified native|forbidden/i.test(r?.erro || "");
    titulo.textContent = semConector ? "Não instalado" : "Com problema";
    detalhe.textContent = semConector
      ? "Dê dois cliques em conector-anydesk\\ConectorAnyDesk.exe e reabra o Chrome. Sem ele, o Conectar abre pelo link do AnyDesk."
      : r?.erro || "sem resposta";
  }
})();

$("form-conectar").addEventListener("submit", e => {
  e.preventDefault();
  conectar(campo.value.replace(/\D/g, ""), $("botao-conectar"));
});
campo.focus();

// ---------- Opções ----------

(async () => {
  const config = { ...CONFIG_PADRAO, ...((await chrome.storage.local.get("tzConfig")).tzConfig || {}) };
  for (const [idCampo, chave] of [["opcao-ocr", "ocrAutomatico"], ["opcao-historico", "botaoHistorico"]]) {
    const caixa = $(idCampo);
    caixa.checked = config[chave];
    caixa.addEventListener("change", async () => {
      config[chave] = caixa.checked;
      await chrome.storage.local.set({ tzConfig: config });
    });
  }
})();

// ---------- Cache do OCR (imagens já lidas não são lidas de novo) ----------

const CACHE_PREFIXO = "tzOcr:";

async function mostrarCache() {
  let chaves = [];
  try {
    const tudo = chrome.storage.local.getKeys
      ? await chrome.storage.local.getKeys()
      : Object.keys(await chrome.storage.local.get(null));
    chaves = tudo.filter(c => c.startsWith(CACHE_PREFIXO));
  } catch {}
  $("cache-texto").textContent = chaves.length === 1
    ? "1 imagem já lida guardada"
    : `${chaves.length} imagens já lidas guardadas`;
  $("cache-texto").title = "Ao reabrir um ticket, essas imagens mostram o ID na hora, sem ler de novo.";
  $("cache-limpar").hidden = chaves.length === 0;
  return chaves;
}
mostrarCache();

$("cache-limpar").addEventListener("click", async () => {
  const chaves = await mostrarCache();
  if (chaves.length) await chrome.storage.local.remove(chaves);
  mostrarCache();
});
