// ===== Conexões do AnyDesk por ticket: gravação e leitura =====
// Usado nas páginas do Zendesk (historico.js) e no painel da extensão (popup.js).
// Fica no chrome.storage.local (só neste navegador):
//   { "<ticket>": { conexoes: [{ id, quando, vezes, origem }] } }

const HIST_CHAVE = "tzHistoricoAnyDesk";
const HIST_MAX_POR_TICKET = 10;
const HIST_MAX_TICKETS = 200;

async function histLer() {
  try {
    const dados = (await chrome.storage.local.get(HIST_CHAVE))[HIST_CHAVE];
    return dados && typeof dados === "object" ? dados : {};
  } catch {
    return {};
  }
}

async function histSalvar(hist) {
  // Mantém só os tickets usados mais recentemente, e só as conexões
  // (dados de versões antigas, como cliente e assunto, saem aqui)
  const tickets = Object.entries(hist)
    .filter(([, t]) => t?.conexoes?.length)
    .sort((a, b) => b[1].conexoes[0].quando - a[1].conexoes[0].quando)
    .slice(0, HIST_MAX_TICKETS)
    .map(([ticket, t]) => [ticket, { conexoes: t.conexoes }]);
  await chrome.storage.local.set({ [HIST_CHAVE]: Object.fromEntries(tickets) });
}

// Grava uma conexão no ticket
async function histRegistrar({ id, origem, ticket }) {
  if (!ticket) return;
  const hist = await histLer();
  const dados = hist[ticket] ||= { conexoes: [] };

  const agora = Date.now();
  const item = dados.conexoes.find(c => c.id === id);
  if (item) {
    item.quando = agora;
    item.vezes = (item.vezes || 1) + 1;
    if (origem) item.origem = item.origem || origem;
  } else {
    dados.conexoes.push({ id, quando: agora, vezes: 1, origem });
  }
  dados.conexoes.sort((a, b) => b.quando - a.quando);
  dados.conexoes.length = Math.min(dados.conexoes.length, HIST_MAX_POR_TICKET);
  await histSalvar(hist);
}

async function histRemover(ticket, id) {
  const hist = await histLer();
  if (!hist[ticket]) return;
  hist[ticket].conexoes = hist[ticket].conexoes.filter(c => c.id !== id);
  if (!hist[ticket].conexoes.length) delete hist[ticket];
  await histSalvar(hist);
}

function histQuando(ms) {
  const d = new Date(ms);
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dia = new Date(d); dia.setHours(0, 0, 0, 0);
  const dias = Math.round((hoje - dia) / 864e5);
  if (dias === 0) return `hoje ${hora}`;
  if (dias === 1) return `ontem ${hora}`;
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hora}`;
}
