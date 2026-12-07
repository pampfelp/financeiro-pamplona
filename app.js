// Financeiro Pamplona — lógica do app. Firestore no lugar do Apps Script:
// onSnapshot mantém tudo em tempo real, sem precisar recarregar a página.
// Regras de negócio (vencimento em dia útil, cálculo do dashboard, limite do
// cartão) foram trazidas do Code.gs original e agora rodam aqui no navegador.
//
// A única exceção é a integração de Open Finance (Pluggy, aba "Conexões
// Bancárias") — o clientId/clientSecret da Pluggy NUNCA podem aparecer aqui
// (este arquivo é público, visível por "ver código-fonte"), então o app.js
// só fala com um Apps Script mínimo (Code.gs) que guarda esses segredos nas
// Script Properties e repassa as chamadas pra API da Pluggy. Veja
// PLUGGY_PROXY_URL em firebase-init.js e a seção "CONEXÕES BANCÁRIAS" abaixo.

import { db, PLUGGY_PROXY_URL } from "./firebase-init.js?v=20261207e";
import { esc } from "./shared.js?v=20261207e";
import { opcoesParaJev, historicoDaChave, montarPedidoJev, lerRespostaJev, decidirJev } from "./jev.js?v=20261207e";
import {
  collection, addDoc, updateDoc, deleteDoc, setDoc, doc, increment,
  onSnapshot, query, orderBy, where, getDocs, serverTimestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

// Nunca emoji (padrão do segundo cérebro, decisoes.md #5) — sempre SVG
// inline estilo "feather": viewBox 24x24, stroke=currentColor, traço fino
// arredondado, dentro de <span class="ico">. Usado nos botões/títulos
// montados via template string em JS; os ícones do menu lateral (estáticos)
// ficam direto no index.html no mesmo estilo.
const ICONS = {
  cartao: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>`,
  banco: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 3 21 9 3 9"/><line x1="5" y1="9" x2="5" y2="21"/><line x1="9" y1="9" x2="9" y2="21"/><line x1="15" y1="9" x2="15" y2="21"/><line x1="19" y1="9" x2="19" y2="21"/><line x1="3" y1="21" x2="21" y2="21"/></svg>`,
  atualizar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>`,
  lapis: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`,
};

// Ícones dos planos (crença 5: nunca emoji). O campo `icone` do plano guarda o
// nome do ícone. Planos criados antes de 2026-10-12 guardam o emoji, e
// ICONE_PLANO_LEGADO traduz cada um (escrito com \u para o código não conter emoji).
const ICONES_PLANO = {
  alvo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>`,
  casa: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`,
  carro: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`,
  viagem: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
  estudo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>`,
  casamento: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
  celular: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>`,
  notebook: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
  moveis: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`,
  festa: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>`,
  praia: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`,
  bicicleta: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/><circle cx="15" cy="5" r="1"/></svg>`,
};
const NOMES_ICONES_PLANO = { alvo: "Meta", casa: "Casa", carro: "Carro", viagem: "Viagem", estudo: "Estudo", casamento: "Casamento", celular: "Celular", notebook: "Notebook", moveis: "Móveis", festa: "Festa", praia: "Praia", bicicleta: "Bicicleta" };
const ICONE_PLANO_LEGADO = {
  "\u{1F3AF}": "alvo", "\u{1F3E0}": "casa", "\u{1F697}": "carro", "\u2708": "viagem",
  "\u{1F393}": "estudo", "\u{1F48D}": "casamento", "\u{1F4F1}": "celular", "\u{1F4BB}": "notebook",
  "\u{1F6CB}": "moveis", "\u{1F389}": "festa", "\u{1F3D6}": "praia", "\u{1F6B2}": "bicicleta",
};
function slugIconePlano(valor) {
  if (valor && ICONES_PLANO[valor]) return valor;
  const limpo = String(valor || "").replace(/\uFE0F/g, "");
  return ICONE_PLANO_LEGADO[limpo] || "alvo";
}
function iconePlano(valor) {
  return `<span class="ico">${ICONES_PLANO[slugIconePlano(valor)]}</span>`;
}

const STATE = {
  lancamentos: [],
  movimentacoes: [],
  cartoes: [],
  comprasParceladas: [],
  recorrentes: [],
  historico: [],
  feriados: [],
  planos: [],
  pessoas: [],
  conexoesBancarias: [],
  cartoesOpenFinance: [],
  regrasCategorizacaoOF: [],
  config: { rendaMensal: 0, saldoInicial: 0 },
  filtroMovDataDe: primeiroDiaMesAtualISO(),
  filtroMovDataAte: ultimoDiaMesAtualISO(),
  paginaMov: 1,
  filtroMovPessoa: "",
  filtroMovBanco: "",
  filtroMovTipoConta: "",
  filtroMovRevisado: "",
  filtroMovTipo: "",
  filtroMovPago: "",
  buscaLivreMov: "",
  filtroDashDe: primeiroDiaMesAtualISO(),
  filtroDashAte: formatarDataISO(new Date()),
  filtroDashTipo: "",
  filtroDashBanco: "",
  filtroDashCategoria: "",
  filtroDashCategoriasOutras: null,
  paginaDashTransacoes: 1
};

// Evita sincronizar a mesma conexão bancária mais de uma vez por sessão —
// o listener de conexoesBancarias dispara de novo a cada escrita (inclusive
// as que a própria sincronização faz), então sem essa guarda viraria loop.
const conexoesAutoSincronizadasNestaSessao = new Set();

let recorrentesCarregados = false;
let jaVerificouRecorrentesPendentes = false;
let lancamentosCarregados = false;

// Quando o modal "Novo lançamento" é aberto a partir de um campo específico
// (ex: o select de Movimentações), guardamos aqui pra, depois de salvar,
// selecionar automaticamente o lançamento recém-criado nesse campo.
let selectAlvoNovoLancamento = null;
let pendingSelecaoLancamento = null; // { selectId, lancamentoId }

// Mesma ideia, só que pro modal "Nova pessoa" (campo "Quem comprou").
let selectAlvoNovaPessoa = null;
let pendingSelecaoPessoa = null; // { selectId, nome }

/* ══════════════ HELPERS ══════════════ */
// esc() vem de shared.js — é usado igual aqui e no planilha.html, então mora
// num módulo compartilhado em vez de duplicado nos dois arquivos.

function moeda(v) {
  return (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function arredondar2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

// Converte "yyyy-MM-dd" pra "dd/MM/yyyy" só por texto — evita o bug clássico
// de fuso horário de criar um Date() a partir de uma string ISO.
function dataBR(iso) {
  if (!iso) return "—";
  const [a, m, d] = String(iso).split("-");
  return `${d}/${m}/${a}`;
}

// "yyyy-MM-dd" -> Date local (meia-noite no fuso do navegador), sem o
// deslocamento de um dia que "new Date('yyyy-MM-dd')" causa (ele interpreta
// como UTC).
function parseDataLocal(str) {
  const [ano, mes, dia] = String(str).split("-").map(Number);
  return new Date(ano, mes - 1, dia);
}

function formatarDataISO(d) {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

function primeiroDiaMesAtualISO() {
  const hoje = new Date();
  return formatarDataISO(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
}

function ultimoDiaMesAtualISO() {
  const hoje = new Date();
  return formatarDataISO(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0));
}

function tsParaMillis(ts) {
  if (!ts) return Date.now();
  if (ts.toMillis) return ts.toMillis();
  return Number(ts) || 0;
}

function fmtDataHora(ts) {
  if (!ts || !ts.toDate) return "agora mesmo";
  const d = ts.toDate();
  return d.toLocaleDateString("pt-BR") + " às " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function mostrarToast(msg, erro) {
  const el = document.getElementById("toast");
  document.getElementById("toast-title").textContent = erro ? "Erro" : "Aviso";
  document.getElementById("toast-msg").textContent = msg;
  el.classList.remove("hidden");
  el.classList.toggle("erro", !!erro);
  clearTimeout(mostrarToast._t);
  mostrarToast._t = setTimeout(() => el.classList.add("hidden"), erro ? 7000 : 3500);
}

// Substituto customizado pra confirm() nativo do navegador — nunca usar
// confirm()/alert()/prompt() nativos (padrão do segundo cérebro, decisoes.md
// #3). Uso: if (!(await confirmar("Excluir X?"))) return;
let resolverConfirmar = null;
function confirmar(mensagem, { textoConfirmar = "Excluir", textoCancelar = "Cancelar" } = {}) {
  return new Promise((resolve) => {
    resolverConfirmar = resolve;
    document.getElementById("confirmar-mensagem").textContent = mensagem;
    document.getElementById("btn-confirmar-ok").textContent = textoConfirmar;
    document.getElementById("btn-confirmar-cancelar").textContent = textoCancelar;
    document.getElementById("modal-confirmar").classList.add("active");
  });
}
function fecharModalConfirmar(resultado) {
  document.getElementById("modal-confirmar").classList.remove("active");
  if (resolverConfirmar) {
    resolverConfirmar(resultado);
    resolverConfirmar = null;
  }
}
document.getElementById("btn-confirmar-cancelar").addEventListener("click", () => fecharModalConfirmar(false));
document.getElementById("btn-confirmar-ok").addEventListener("click", () => fecharModalConfirmar(true));
document.getElementById("modal-confirmar").addEventListener("click", (e) => {
  if (e.target.id === "modal-confirmar") fecharModalConfirmar(false);
});

function mapaLancamentos() {
  const m = {};
  STATE.lancamentos.forEach((l) => (m[l.id] = l));
  return m;
}

// Um cartão pode ser do cadastro manual (STATE.cartoes) OU descoberto via
// Open Finance (STATE.cartoesOpenFinance) — os dois espaços de ID nunca
// colidem (são de coleções diferentes do Firestore), então dá pra tratar
// como um "cartaoId" só na hora de exibir/selecionar. Devolve null se não
// achar em nenhum dos dois.
function buscarCartaoUnificado(cartaoId) {
  if (!cartaoId) return null;
  const manual = STATE.cartoes.find((c) => c.id === cartaoId);
  if (manual) return { ...manual, origemCartao: "manual", nomeExibicao: manual.nome };
  const of = STATE.cartoesOpenFinance.find((c) => c.id === cartaoId);
  if (of) return { ...of, origemCartao: "openFinance", nomeExibicao: `${of.instituicao} — ${of.nome}` };
  return null;
}

// "Filtro mestre" das conexões bancárias: cada conexão tem um interruptor
// "Incluir no uso pessoal" (aba Conexões Bancárias). Uma conexão desligada
// some do Dashboard e de Movimentações em todo o app — só volta a aparecer
// religando o interruptor lá, não tem um jeito de "espiar" só numa tela.
// Serve pra separar conta PJ compartilhada de uso pessoal, por exemplo.
function conexoesAtivasParaPessoal() {
  const set = new Set();
  STATE.conexoesBancarias.forEach((c) => { if (c.ativoParaPessoal !== false) set.add(c.id); });
  return set;
}

// Dado antigo do Open Finance sem "conexaoId" (importado antes desse campo
// existir) fica visível por padrão — não escondemos algo sem saber de qual
// banco veio, pra não sumir dado sem explicação.
function movimentacaoVisivel(m, conexoesAtivas) {
  if (m.origem !== "Open Finance") return true;
  if (!m.conexaoId) return true;
  return conexoesAtivas.has(m.conexaoId);
}

/* ══════════════ REGRAS DE NEGÓCIO (vindas do Code.gs original) ══════════════ */

function ehDiaUtil(date, feriadosSet) {
  const diaSemana = date.getDay(); // 0=domingo, 6=sábado
  if (diaSemana === 0 || diaSemana === 6) return false;
  if (feriadosSet.has(formatarDataISO(date))) return false;
  return true;
}

// Vencimento cai no dia configurado (ou no último dia do mês, se o mês for
// mais curto). Se cair em fim de semana/feriado: empurra pro próximo dia
// útil, a menos que seja o último dia do mês — aí antecipa pro dia útil
// anterior. "referencia" pode ser um Date ou undefined (usa hoje).
function calcularProximoVencimento(diaVencimento, referencia) {
  const feriadosSet = new Set(STATE.feriados.map((f) => f.data));
  const hoje = referencia ? new Date(referencia) : new Date();
  const ano = hoje.getFullYear();
  const mes = hoje.getMonth();
  const ultimoDiaMes = new Date(ano, mes + 1, 0).getDate();
  const dia = Math.min(Number(diaVencimento), ultimoDiaMes);
  const ehUltimoDia = dia === ultimoDiaMes;
  let venc = new Date(ano, mes, dia);

  if (!ehDiaUtil(venc, feriadosSet)) {
    const passo = ehUltimoDia ? -1 : 1;
    while (!ehDiaUtil(venc, feriadosSet)) {
      venc.setDate(venc.getDate() + passo);
    }
  }
  return formatarDataISO(venc);
}

// Em qual mês cai a primeira fatura de uma compra (parcelada ou à vista): se
// foi feita antes do dia de fechamento, ela soma na fatura que está fechando
// agora (mesmo mês da compra); se foi feita no dia do fechamento ou depois,
// o fechamento deste mês já passou, então ela cai na fatura do mês seguinte.
function calcularCicloInicial(dataCompraStr, diaFechamento) {
  const d = parseDataLocal(dataCompraStr);
  const mes = d.getMonth() + (d.getDate() < diaFechamento ? 0 : 1);
  const normalizado = new Date(d.getFullYear(), mes, 1);
  return { ano: normalizado.getFullYear(), mes: normalizado.getMonth() };
}

// "Limite utilizado" = soma das parcelas desse cartão ainda não pagas —
// volta a subir sozinho conforme as parcelas são marcadas como pagas.
function calcularLimiteUtilizado(cartaoId) {
  let total = 0;
  STATE.movimentacoes.forEach((m) => {
    if (m.cartaoId && String(m.cartaoId) === String(cartaoId) && m.pago !== true) {
      total += Number(m.valor) || 0;
    }
  });
  return total;
}

// Valor total das parcelas de cartão ainda não pagas cujo vencimento cai no
// mês atual — é o que você precisa separar do salário pra pagar a fatura.
// Sem cartaoId, soma todos os cartões; com cartaoId, soma só aquele cartão.
function calcularFaturaMesAtual(cartaoId) {
  const hoje = new Date();
  const anoMesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
  let total = 0;
  STATE.movimentacoes.forEach((m) => {
    if (!m.cartaoId) return;
    if (cartaoId && String(m.cartaoId) !== String(cartaoId)) return;
    if (m.pago === true) return;
    if (String(m.data || "").slice(0, 7) !== anoMesAtual) return;
    total += Number(m.valor) || 0;
  });
  return total;
}

function calcularDashboard() {
  const mapaLanc = mapaLancamentos();
  const rendaMensal = Number(STATE.config.rendaMensal) || 0;
  const saldoInicial = Number(STATE.config.saldoInicial) || 0;

  const hoje = new Date();
  const anoMes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;

  let saldoAtual = saldoInicial;
  let saidasNaoPagas = 0;
  let entradasNaoPagas = 0;
  let saidasPagasMes = 0;
  let parcelasCartaoFuturas = 0;

  const conexoesAtivas = conexoesAtivasParaPessoal();
  STATE.movimentacoes.forEach((m) => {
    if (!movimentacaoVisivel(m, conexoesAtivas)) return;
    const l = mapaLanc[m.lancamentoId] || {};
    const valor = Number(m.valor) || 0;
    const ehSaida = l.tipo === "Saida";
    const dataAnoMes = String(m.data || "").slice(0, 7);
    // Uma movimentação de cartão (compra, pagamento ou crédito de
    // rotativo) nunca mexe direto no saldo da conta — é o ciclo do
    // cartão. O dinheiro só sai de verdade da conta quando a fatura é
    // paga, e isso já entra como uma movimentação bancária separada
    // (Saída, vinda do banco). Contar as duas coisas juntas inflava o
    // saldo atual — foi o que o Felipe percebeu comparando com o Meu
    // Pluggy.
    const ehCartao = m.contaTipo === "cartao" || !!m.cartaoId;
    // Transferência entre contas (dinheiro mudando de bolso) não conta
    // como gasto pro orçamento do mês nem como algo a pagar/receber —
    // só o saldo em conta em si é afetado (e isso o próprio saldoAtual já
    // reflete certinho, já que os dois lados de uma troca se cancelam).
    const ehTransferencia = l.tipo === "Transferencia";

    if (m.pago === true) {
      if (!ehCartao) saldoAtual += ehSaida ? -valor : valor;
      if (!ehTransferencia && ehSaida && dataAnoMes === anoMes) saidasPagasMes += valor;
    } else {
      if (!ehTransferencia) {
        if (ehSaida) saidasNaoPagas += valor;
        else entradasNaoPagas += valor;
      }
      if (m.cartaoId) parcelasCartaoFuturas += valor;
    }
  });

  const saldoPrevisto = saldoAtual - saidasNaoPagas + entradasNaoPagas;

  const diaAtual = hoje.getDate();
  const ultimoDiaMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
  const diasRestantes = ultimoDiaMes - diaAtual + 1;
  const gastoSugerido = diasRestantes > 0 ? saldoAtual / diasRestantes : 0;

  const percentualRendaGasta = rendaMensal > 0 ? (saidasPagasMes / rendaMensal) * 100 : 0;
  const gastoPermitidoAteHoje = rendaMensal > 0 ? (rendaMensal / ultimoDiaMes) * diaAtual : 0;

  return { saldoAtual, saldoPrevisto, gastoSugerido, percentualRendaGasta, gastoPermitidoAteHoje, diasRestantes, parcelasCartaoFuturas };
}

/* ══════════════ NAVEGAÇÃO ══════════════ */

document.querySelectorAll(".sidebar a[data-view]").forEach((a) => {
  a.addEventListener("click", () => trocarView(a.dataset.view));
});

function trocarView(nome) {
  document.querySelectorAll(".sidebar a[data-view]").forEach((x) => x.classList.remove("active"));
  document.querySelector(`.sidebar a[data-view="${nome}"]`).classList.add("active");
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.getElementById("view-" + nome).classList.add("active");
  fecharMenuMobile();
}

function fecharMenuMobile() {
  document.getElementById("sidebar").classList.remove("mobile-open");
  document.getElementById("sidebar-backdrop").classList.remove("active");
}
document.getElementById("btn-abrir-menu").addEventListener("click", () => {
  document.getElementById("sidebar").classList.add("mobile-open");
  document.getElementById("sidebar-backdrop").classList.add("active");
});
document.getElementById("sidebar-backdrop").addEventListener("click", fecharMenuMobile);

/* ══════════════ RENDERIZAÇÃO ══════════════ */

function renderAll() {
  renderLancamentos();
  renderMovimentacoes();
  renderCartoes();
  renderComprasParceladas();
  renderParcelasCartao();
  renderPagamentosFatura();
  renderRecorrentes();
  renderHistorico();
  renderDashboard();
}

function renderLancamentos() {
  const body = document.getElementById("lancs-body");
  if (!STATE.lancamentos.length) {
    body.innerHTML = '<tr><td colspan="4" class="empty">Nenhum lançamento cadastrado ainda.</td></tr>';
  } else {
    body.innerHTML = STATE.lancamentos.map((l) => (
      `<tr><td>${esc(l.nome)}</td><td><span class="badge-tipo ${l.tipo}">${rotuloTipo(l.tipo)}</span></td>` +
      `<td>${esc(l.categoria)}</td><td><button class="btn-small" data-editar-lanc="${l.id}">Editar</button></td></tr>`
    )).join("");
    document.querySelectorAll("[data-editar-lanc]").forEach((btn) => {
      btn.addEventListener("click", () => abrirModalEdicaoLancamento(btn.dataset.editarLanc));
    });
  }
  preencherSelectsLancamento();
}

const CAMPOS_BUSCA_LANCAMENTO = [
  "edit-mov-lancamento", "edit-rec-lancamento", "edit-compra-lancamento",
  "qa-mov-lancamento", "qa-compra-lancamento", "qa-rec-lancamento"
];

// "Transferencia" (sem acento, igual "Saida") é o valor interno pro tipo
// "troca entre contas" — dinheiro mudando de bolso, não é ganho nem
// gasto de verdade, então fica de fora das somas de Entrada/Saída em
// relatórios (KPIs, gráficos), mas continua aparecendo nas listagens.
function rotuloTipo(tipo) {
  if (!tipo) return "";
  if (tipo === "Entrada") return "Entrada";
  if (tipo === "Transferencia") return "Transferência";
  return "Saída";
}

function rotuloLancamento(l) {
  return `${l.nome} (${rotuloTipo(l.tipo)} — ${l.categoria})`;
}

// Cada campo "Lançamento" é, por baixo dos panos, um <input type="hidden">
// com o MESMO id que o <select> antigo tinha — todo o resto do código
// (leituras de .value, validações) continua funcionando sem mudar nada. O
// que aparece pra digitar é um <input type="text"> com sufixo "-busca",
// com uma lista de opções própria (".combo-dropdown", não um <datalist>
// nativo — no Chrome do Android o datalist vira uma sugestão em cima do
// teclado em vez de uma lista de verdade, o que confundia mais do que
// ajudava). Esta função escreve nos dois: o hidden (ID) e o texto visível
// (rótulo), a partir de um lancamentoId.
function definirComboLancamento(id, lancamentoId) {
  const hidden = document.getElementById(id);
  const busca = document.getElementById(id + "-busca");
  const l = STATE.lancamentos.find((x) => x.id === lancamentoId);
  hidden.value = l ? l.id : "";
  if (busca) busca.value = l ? rotuloLancamento(l) : "";
}

// Desenha as opções do dropdown de um campo de busca, filtradas pelo termo
// digitado (contém, sem diferenciar maiúsculas/minúsculas).
function renderOpcoesCombo(id, termo) {
  const dropdown = document.getElementById("dd-" + id);
  if (!dropdown) return;
  const alvo = (termo || "").trim().toLowerCase();
  const opcoes = STATE.lancamentos
    .filter((l) => !alvo || rotuloLancamento(l).toLowerCase().includes(alvo))
    .sort((a, b) => rotuloLancamento(a).localeCompare(rotuloLancamento(b), "pt-BR"));
  dropdown.innerHTML = opcoes.length
    ? opcoes.map((l) => `<div class="combo-opcao" data-id="${l.id}">${esc(rotuloLancamento(l))}</div>`).join("")
    : '<div class="combo-vazio">Nenhum lançamento encontrado.</div>';
}

// Liga cada campo de busca ao seu dropdown e ao hidden correspondente — só
// precisa rodar uma vez (não a cada render), senão os listeners se
// acumulariam. Ao focar, o campo esvazia e mostra TODAS as opções (em vez
// de exigir apagar o texto já selecionado pra ver as outras); ao digitar,
// filtra a lista; ao escolher uma opção, grava no hidden e fecha; ao sair
// sem escolher nada, volta a mostrar o que já estava selecionado.
function iniciarBuscaLancamento() {
  CAMPOS_BUSCA_LANCAMENTO.forEach((id) => {
    const busca = document.getElementById(id + "-busca");
    const hidden = document.getElementById(id);
    const dropdown = document.getElementById("dd-" + id);
    if (!busca || !hidden || !dropdown) return;

    busca.addEventListener("focus", () => {
      busca.value = "";
      renderOpcoesCombo(id, "");
      dropdown.classList.add("active");
    });
    busca.addEventListener("input", () => {
      renderOpcoesCombo(id, busca.value);
      dropdown.classList.add("active");
    });
    // "mousedown" (não "click") + preventDefault: dispara antes do "blur"
    // do campo de texto, então a seleção acontece sem o dropdown já ter
    // fechado o campo por trás.
    dropdown.addEventListener("mousedown", (e) => {
      const opcao = e.target.closest(".combo-opcao");
      if (!opcao) return;
      e.preventDefault();
      definirComboLancamento(id, opcao.dataset.id);
      dropdown.classList.remove("active");
    });
    busca.addEventListener("blur", () => {
      setTimeout(() => {
        dropdown.classList.remove("active");
        const l = STATE.lancamentos.find((x) => x.id === hidden.value);
        busca.value = l ? rotuloLancamento(l) : "";
      }, 150);
    });
  });
}

const CAMPOS_BUSCA_CATEGORIA = ["edit-lanc-categoria", "novo-lanc-categoria"];

// Mesmo componente de dropdown do Lançamento, mas pro campo Categoria —
// que é texto livre (dá pra digitar uma categoria nova, não precisa
// escolher só entre as existentes). Por isso, ao sair do campo, só
// restaura o valor anterior se ele ficou vazio (evita perder a categoria
// sem querer); um texto novo digitado é sempre aceito.
function iniciarBuscaCategoria() {
  CAMPOS_BUSCA_CATEGORIA.forEach((id) => {
    const input = document.getElementById(id);
    const dropdown = document.getElementById("dd-" + id);
    if (!input || !dropdown) return;
    let valorAoFocar = "";

    function renderOpcoesCategoria(filtro) {
      const termo = (filtro || "").trim().toLowerCase();
      const categorias = [...new Set(STATE.lancamentos.map((l) => l.categoria).filter(Boolean))]
        .filter((c) => !termo || c.toLowerCase().includes(termo))
        .sort((a, b) => a.localeCompare(b, "pt-BR"));
      dropdown.innerHTML = categorias.length
        ? categorias.map((c) => `<div class="combo-opcao" data-valor="${esc(c)}">${esc(c)}</div>`).join("")
        : '<div class="combo-vazio">Nenhuma categoria encontrada.</div>';
    }

    input.addEventListener("focus", () => {
      valorAoFocar = input.value;
      input.value = "";
      renderOpcoesCategoria("");
      dropdown.classList.add("active");
    });
    input.addEventListener("input", () => {
      renderOpcoesCategoria(input.value);
      dropdown.classList.add("active");
    });
    dropdown.addEventListener("mousedown", (e) => {
      const opcao = e.target.closest(".combo-opcao");
      if (!opcao) return;
      e.preventDefault();
      input.value = opcao.dataset.valor;
      dropdown.classList.remove("active");
    });
    input.addEventListener("blur", () => {
      setTimeout(() => {
        dropdown.classList.remove("active");
        if (!input.value.trim()) input.value = valorAoFocar;
      }, 150);
    });
  });
}

function preencherSelectsLancamento() {
  const mapaPorId = mapaLancamentos();

  CAMPOS_BUSCA_LANCAMENTO.forEach((id) => {
    const hidden = document.getElementById(id);
    const busca = document.getElementById(id + "-busca");

    if (pendingSelecaoLancamento && pendingSelecaoLancamento.selectId === id && mapaPorId[pendingSelecaoLancamento.lancamentoId]) {
      definirComboLancamento(id, pendingSelecaoLancamento.lancamentoId);
      pendingSelecaoLancamento = null;
    } else if (hidden.value && !mapaPorId[hidden.value]) {
      // O lançamento selecionado foi excluído — limpa em vez de deixar um
      // ID morto guardado.
      hidden.value = "";
      if (busca) busca.value = "";
    } else if (hidden.value && busca && document.activeElement !== busca) {
      // Mantém o texto visível sincronizado (ex: se o nome do lançamento
      // mudou), mas nunca sobrescreve enquanto a pessoa está digitando.
      busca.value = rotuloLancamento(mapaPorId[hidden.value]);
    }
  });
}

/* ══════════════ MODAL: NOVO LANÇAMENTO (reutilizado em várias telas) ══════════════ */

function abrirModalNovoLancamento(selectAlvoId) {
  selectAlvoNovoLancamento = selectAlvoId || null;
  document.getElementById("novo-lanc-nome").value = "";
  document.getElementById("novo-lanc-tipo").value = "Entrada";
  document.getElementById("novo-lanc-categoria").value = "";
  document.getElementById("modal-novo-lancamento").classList.add("active");
  document.getElementById("novo-lanc-nome").focus();
}
function fecharModalNovoLancamento() {
  document.getElementById("modal-novo-lancamento").classList.remove("active");
  selectAlvoNovoLancamento = null;
}
document.querySelectorAll("[data-abrir-novo-lancamento]").forEach((btn) => {
  btn.addEventListener("click", () => abrirModalNovoLancamento(btn.dataset.abrirNovoLancamento));
});
document.getElementById("btn-cancelar-novo-lancamento").addEventListener("click", fecharModalNovoLancamento);
document.getElementById("modal-novo-lancamento").addEventListener("click", (e) => {
  if (e.target.id === "modal-novo-lancamento") fecharModalNovoLancamento();
});
document.getElementById("btn-salvar-novo-lancamento").addEventListener("click", async () => {
  const nome = document.getElementById("novo-lanc-nome").value.trim();
  const tipo = document.getElementById("novo-lanc-tipo").value;
  const categoria = document.getElementById("novo-lanc-categoria").value.trim();
  if (!nome || !categoria) return mostrarToast("Preencha nome e categoria.", true);
  try {
    const ref = await addDoc(collection(db, "lancamentos"), { nome, tipo, categoria, createdAt: serverTimestamp() });
    if (selectAlvoNovoLancamento) {
      pendingSelecaoLancamento = { selectId: selectAlvoNovoLancamento, lancamentoId: ref.id };
    }
    mostrarToast("Lançamento cadastrado!");
    fecharModalNovoLancamento();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

/* ══════════════ MODAL: NOVA PESSOA (reutilizado em "Quem comprou") ══════════════ */

function preencherSelectsPessoa() {
  const opcoes = '<option value="">— Não informado —</option>' +
    STATE.pessoas.map((p) => `<option value="${esc(p.nome)}">${esc(p.nome)}</option>`).join("");
  ["edit-mov-responsavel", "edit-compra-responsavel", "qa-mov-responsavel", "qa-compra-responsavel"].forEach((id) => {
    const sel = document.getElementById(id);
    const valorAtual = sel.value;
    sel.innerHTML = opcoes;
    if (pendingSelecaoPessoa && pendingSelecaoPessoa.selectId === id && STATE.pessoas.some((p) => p.nome === pendingSelecaoPessoa.nome)) {
      sel.value = pendingSelecaoPessoa.nome;
      pendingSelecaoPessoa = null;
    } else if (valorAtual) {
      sel.value = valorAtual;
    }
  });
}

// Registros antigos podem ter "responsavel" como texto livre que não bate
// com nenhuma pessoa cadastrada — garante que o valor apareça mesmo assim
// (marcado como "não cadastrado"), em vez de sumir silenciosamente do select.
function garantirOpcaoPessoa(selectId, nome) {
  if (!nome) return;
  const sel = document.getElementById(selectId);
  if (![...sel.options].some((o) => o.value === nome)) {
    sel.insertAdjacentHTML("beforeend", `<option value="${esc(nome)}">${esc(nome)} (não cadastrado)</option>`);
  }
  sel.value = nome;
}

function abrirModalNovaPessoa(selectAlvoId) {
  selectAlvoNovaPessoa = selectAlvoId || null;
  document.getElementById("nova-pessoa-nome").value = "";
  document.getElementById("modal-nova-pessoa").classList.add("active");
  document.getElementById("nova-pessoa-nome").focus();
}
function fecharModalNovaPessoa() {
  document.getElementById("modal-nova-pessoa").classList.remove("active");
  selectAlvoNovaPessoa = null;
}
document.querySelectorAll("[data-abrir-nova-pessoa]").forEach((btn) => {
  btn.addEventListener("click", () => abrirModalNovaPessoa(btn.dataset.abrirNovaPessoa));
});
document.getElementById("btn-cancelar-nova-pessoa").addEventListener("click", fecharModalNovaPessoa);
document.getElementById("modal-nova-pessoa").addEventListener("click", (e) => {
  if (e.target.id === "modal-nova-pessoa") fecharModalNovaPessoa();
});
document.getElementById("btn-salvar-nova-pessoa").addEventListener("click", async () => {
  const nome = document.getElementById("nova-pessoa-nome").value.trim();
  if (!nome) return mostrarToast("Digite um nome.", true);
  if (STATE.pessoas.some((p) => p.nome.toLowerCase() === nome.toLowerCase())) {
    return mostrarToast("Já existe uma pessoa com esse nome.", true);
  }
  try {
    await addDoc(collection(db, "pessoas"), { nome, createdAt: serverTimestamp() });
    if (selectAlvoNovaPessoa) pendingSelecaoPessoa = { selectId: selectAlvoNovaPessoa, nome };
    mostrarToast("Pessoa cadastrada!");
    fecharModalNovaPessoa();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

// Conta pendente não pode sumir da tela só porque o filtro de período mudou —
// senão você troca o mês, ela some, e você esquece de pagar. Todo PENDENTE
// com vencimento de até 90 dias atrás (ou no futuro) fura o filtro de data e
// continua aparecendo — e somando no "A pagar" — até ser pago ou excluído.
// Passou de 90 dias vencido, volta a respeitar o filtro (senão a lista vira
// um cemitério de coisa velha que nunca vai ser quitada).
const DIAS_PENDENTE_SEMPRE_VISIVEL = 90;

function filtrarPorData(lista) {
  if (!STATE.filtroMovDataDe && !STATE.filtroMovDataAte) return lista;
  const limite = new Date();
  limite.setDate(limite.getDate() - DIAS_PENDENTE_SEMPRE_VISIVEL);
  const dataLimitePendente = formatarDataISO(limite);
  return lista.filter((m) => {
    const data = String(m.data || "");
    if (m.pago !== true && data >= dataLimitePendente) return true;
    if (STATE.filtroMovDataDe && data < STATE.filtroMovDataDe) return false;
    if (STATE.filtroMovDataAte && data > STATE.filtroMovDataAte) return false;
    return true;
  });
}

function filtrarPorPago(lista) {
  if (STATE.filtroMovPago === "") return lista;
  const querPago = STATE.filtroMovPago === "true";
  return lista.filter((m) => !!m.pago === querPago);
}

function filtrarPorPessoa(lista) {
  if (!STATE.filtroMovPessoa) return lista;
  return lista.filter((m) => (m.responsavel || "") === STATE.filtroMovPessoa);
}

function filtrarPorBanco(lista) {
  if (!STATE.filtroMovBanco) return lista;
  return lista.filter((m) => (m.instituicao || "") === STATE.filtroMovBanco);
}

function filtrarPorTipoConta(lista) {
  if (!STATE.filtroMovTipoConta) return lista;
  return lista.filter((m) => (m.contaTipo || "") === STATE.filtroMovTipoConta);
}

function filtrarNaoRevisadas(lista) {
  if (STATE.filtroMovRevisado === "jev") return lista.filter((m) => m.categorizadoPor === "jev");
  if (STATE.filtroMovRevisado !== "nao") return lista;
  return lista.filter((m) => m.origem === "Open Finance" && m.revisado !== true);
}

function filtrarPorTipo(lista) {
  if (!STATE.filtroMovTipo) return lista;
  return lista.filter((m) => m.tipo === STATE.filtroMovTipo);
}

// Um texto só, juntando tudo que aparece na linha (lançamento, banco,
// tipo, categoria, quem comprou, valor, situação, descrição do banco,
// parcela...) — é contra isso que a busca livre compara.
function textoBuscavelMovimentacao(m) {
  return [
    m.nomeLancamento, rotuloTipo(m.tipo), m.categoria, m.responsavel,
    m.instituicao, m.contaTipo === "cartao" ? "cartão" : "", m.descricaoOrigem, m.descricaoCompra,
    m.pago ? "Pago" : "Pendente", moeda(m.valor), m.parcelaAtual ? `Parcela ${m.parcelaAtual}/${m.parcelaTotal || ""}` : ""
  ].filter(Boolean).join(" ").toLowerCase();
}

function filtrarPorBuscaLivre(lista) {
  const termo = STATE.buscaLivreMov.trim().toLowerCase();
  if (!termo) return lista;
  return lista.filter((m) => textoBuscavelMovimentacao(m).includes(termo));
}

// Opções do filtro vêm da união de "pessoas" cadastradas + qualquer nome
// já usado em movimentações (cobre registros antigos com texto livre) —
// assim ninguém some do filtro só porque não foi formalmente cadastrado.
function preencherFiltroPessoa(enriquecidas) {
  const nomes = new Set();
  STATE.pessoas.forEach((p) => nomes.add(p.nome));
  enriquecidas.forEach((m) => { if (m.responsavel) nomes.add(m.responsavel); });
  const sel = document.getElementById("mov-filtro-pessoa");
  const valorAtual = sel.value;
  sel.innerHTML = '<option value="">Todas as pessoas</option>' +
    [...nomes].sort((a, b) => a.localeCompare(b, "pt-BR")).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
  if (valorAtual) sel.value = valorAtual;
}

// Mesma ideia do filtro de pessoa: união das conexões bancárias cadastradas
// + qualquer nome de banco já usado em movimentações importadas.
function preencherFiltroBanco(enriquecidas) {
  const nomes = new Set();
  STATE.conexoesBancarias.forEach((c) => { if (c.instituicao) nomes.add(c.instituicao); });
  enriquecidas.forEach((m) => { if (m.instituicao) nomes.add(m.instituicao); });
  const sel = document.getElementById("mov-filtro-banco");
  const valorAtual = sel.value;
  sel.innerHTML = '<option value="">Todos os bancos</option>' +
    [...nomes].sort((a, b) => a.localeCompare(b, "pt-BR")).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
  if (valorAtual) sel.value = valorAtual;
}

document.getElementById("mov-filtro-pessoa").addEventListener("change", (e) => {
  STATE.filtroMovPessoa = e.target.value;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("mov-filtro-banco").addEventListener("change", (e) => {
  STATE.filtroMovBanco = e.target.value;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("mov-filtro-tipo-conta").addEventListener("change", (e) => {
  STATE.filtroMovTipoConta = e.target.value;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("mov-filtro-revisado").addEventListener("change", (e) => {
  STATE.filtroMovRevisado = e.target.value;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("mov-filtro-tipo").addEventListener("change", (e) => {
  STATE.filtroMovTipo = e.target.value;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
// "input" (não "change") pra filtrar a cada letra digitada, sem precisar
// sair do campo.
document.getElementById("mov-busca-livre").addEventListener("input", (e) => {
  STATE.buscaLivreMov = e.target.value;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});

// Separa por tipo (Entrada/Saída) ANTES de separar por pago/não pago — uma
// entrada não paga é dinheiro a RECEBER, não a pagar (são fluxos opostos,
// misturar os dois num "a pagar" só não fazia sentido). Segue a mesma regra
// do calcularDashboard(): só conta como saída quando o tipo é
// exatamente "Saida"; qualquer outra coisa (Entrada, ou lançamento
// excluído) cai do lado de "receber".
//
// "listaDoPeriodo" é filtrada só por De/Até (chamador passa o resultado de
// filtrarPorData, antes de pessoa/banco/tipo/situação/busca) — o KPI
// sempre mostra o total REAL do período escolhido, não "o que está
// visível agora" na tabela. Buscar um item específico ou olhar só um
// banco não pode fazer o cartão de KPI mentir.
function renderMovKpis(listaDoPeriodo, totalCartaoAberto) {
  let totalPago = 0, qtdPago = 0, totalRecebido = 0, qtdRecebido = 0;
  let totalAPagar = 0, qtdAPagar = 0, totalAReceber = 0, qtdAReceber = 0;
  listaDoPeriodo.forEach((m) => {
    // Transferência entre contas não é ganho nem gasto — dinheiro mudando
    // de bolso, fica de fora dessas somas.
    if (m.tipo === "Transferencia") return;
    const valor = Number(m.valor) || 0;
    const ehSaida = m.tipo === "Saida";
    if (m.pago) {
      if (ehSaida) { totalPago += valor; qtdPago++; } else { totalRecebido += valor; qtdRecebido++; }
    } else {
      if (ehSaida) { totalAPagar += valor; qtdAPagar++; } else { totalAReceber += valor; qtdAReceber++; }
    }
  });
  document.getElementById("mov-kpi-grid").innerHTML =
    kpiCard("Pago no período", moeda(totalPago) + ` <small>(${qtdPago})</small>`, true) +
    kpiCard("Recebido no período", moeda(totalRecebido) + ` <small>(${qtdRecebido})</small>`, true) +
    kpiCard("A pagar no período", moeda(totalAPagar) + ` <small>(${qtdAPagar})</small>`, totalAPagar === 0) +
    kpiCard("A receber no período", moeda(totalAReceber) + ` <small>(${qtdAReceber})</small>`, totalAReceber === 0) +
    // Não é filtrado pelo período De/Até — é sempre o total em aberto agora
    // no cartão (o que vai virar cobrança no vencimento da fatura). Ver o
    // detalhe de cada compra é lá na aba Cartão de Crédito.
    kpiCard("A pagar no cartão", moeda(totalCartaoAberto), totalCartaoAberto === 0);
}

const PAGINA_MOV_TAMANHO = 30;

function renderMovimentacoes() {
  const mapaLanc = mapaLancamentos();
  const mapaCompra = {};
  STATE.comprasParceladas.forEach((c) => (mapaCompra[c.id] = c));
  const conexoesAtivas = conexoesAtivasParaPessoal();
  const enriquecidas = STATE.movimentacoes
    .filter((m) => movimentacaoVisivel(m, conexoesAtivas))
    .map((m) => {
      const l = mapaLanc[m.lancamentoId] || {};
      const compra = m.compraParceladaId ? mapaCompra[m.compraParceladaId] : null;
      return {
        ...m, nomeLancamento: l.nome || "(excluído)", tipo: l.tipo || "", categoria: l.categoria || "",
        descricaoCompra: compra ? compra.descricao : ""
      };
    })
    // Lançamento manual/recorrente não tem hora real (ninguém digita "que
    // horas" pagou o aluguel) — sempre no topo da lista, na frente de
    // qualquer transação vinda do banco, não misturado por data/hora.
    // Entre os vindos do banco, ordena por data+hora de verdade (não só
    // data — "horaTransacaoReal" existe desde que corrigimos o fuso
    // horário da Pluggy); "createdAt" só desempata o que ainda não tem
    // hora real (registro antigo, de antes dessa correção).
    .sort(ordenarPorDataHoraComManualNoTopo);

  // Cartão tem vida própria na aba "Cartão de Crédito" — aqui em
  // Movimentações só interessa o dinheiro que sai/entra de verdade da
  // conta. O que fica devendo no cartão vira só um número resumido no KPI
  // "A pagar no cartão" logo abaixo, não linha por linha.
  const semCartao = enriquecidas.filter((m) => !ehMovimentacaoDeCartao(m));
  const totalCartaoAberto = enriquecidas
    .filter((m) => ehMovimentacaoDeCartao(m) && m.pago !== true)
    .reduce((s, m) => s + (Number(m.valor) || 0), 0);

  preencherFiltroPessoa(semCartao);
  preencherFiltroBanco(semCartao);
  // KPI mostra o dado REAL do período, não "o que está visível agora" —
  // só o filtro de período (De/Até, com a exceção do pendente até 90 dias)
  // entra aqui. Busca livre, pessoa, banco, tipo de conta, revisão, tipo e
  // situação são formas de RECORTAR a lista pra achar algo, não de mudar
  // "quanto eu paguei/recebi nesse período" — misturar os dois faria o
  // cartão de KPI mentir toda vez que alguém só quisesse procurar um item.
  const paraKpis = filtrarPorData(semCartao);
  const filtradas = filtrarPorBuscaLivre(filtrarPorTipo(filtrarNaoRevisadas(filtrarPorPago(filtrarPorTipoConta(filtrarPorBanco(filtrarPorPessoa(paraKpis)))))));

  const totalPaginasMov = Math.max(1, Math.ceil(filtradas.length / PAGINA_MOV_TAMANHO));
  STATE.paginaMov = Math.min(Math.max(1, STATE.paginaMov), totalPaginasMov);
  const inicioPaginaMov = (STATE.paginaMov - 1) * PAGINA_MOV_TAMANHO;
  const paginadas = filtradas.slice(inicioPaginaMov, inicioPaginaMov + PAGINA_MOV_TAMANHO);

  const body = document.getElementById("movs-body");
  if (!filtradas.length) {
    const temFiltro = STATE.filtroMovDataDe || STATE.filtroMovDataAte || STATE.filtroMovPessoa
      || STATE.filtroMovBanco || STATE.filtroMovTipoConta || STATE.filtroMovRevisado
      || STATE.filtroMovTipo || STATE.filtroMovPago || STATE.buscaLivreMov;
    body.innerHTML = `<tr><td colspan="8" class="empty">${temFiltro ? "Nenhuma movimentação com esse filtro." : "Nenhuma movimentação registrada ainda."}</td></tr>`;
  } else {
    body.innerHTML = paginadas.map((m) => {
      const aRevisar = m.origem === "Open Finance" && m.revisado !== true;
      const ehPrevisao = m.previsao === true;
      // Mostra o banco tanto pra transação já confirmada (origem "Open
      // Finance") quanto pra compra parcelada lançada à mão num cartão
      // Open Finance (que só tem "instituicao" preenchido, sem ainda ter
      // vindo do banco de verdade).
      const colunaBanco = (m.origem === "Open Finance" || m.instituicao)
        ? esc(m.instituicao || "não identificado") + (m.contaTipo === "cartao" ? '<span class="sublabel">cartão</span>' : "")
        : "—";
      const rotuloParcela = m.parcelaAtual
        ? `Parcela ${m.parcelaAtual}${m.parcelaTotal ? "/" + m.parcelaTotal : ""}${m.valorTotalCompra ? ` (total ${moeda(m.valorTotalCompra)})` : ""}`
        : "";
      // Enquanto o lançamento ainda for o genérico "Importado do banco", a
      // descrição de verdade que o banco mandou (ex: "Transferência
      // recebida|Fulano de Tal") é mais útil de bater o olho do que o nome
      // genérico — então ela vira a linha principal, e "Importado do
      // banco" desce pra linha de baixo. Assim que você categoriza de
      // verdade, o nome do lançamento escolhido volta a ser o principal.
      const usaDescricaoComoTitulo = m.origem === "Open Finance" && !!m.descricaoOrigem && m.nomeLancamento === "Importado do banco";
      const tituloPrincipal = usaDescricaoComoTitulo ? esc(m.descricaoOrigem) : esc(m.nomeLancamento);
      const badgesNoTitulo = usaDescricaoComoTitulo ? "" : (
        (aRevisar ? ' <span class="stamp revisar">A REVISAR</span>' : "") +
        (ehPrevisao ? ' <span class="stamp reconexao">PREVISÃO</span>' : "")
      );
      // Pra cartão, "data" é o vencimento da fatura, não quando a compra
      // aconteceu — mostra a data real como referência quando for
      // diferente, senão fica parecendo que a compra foi feita no dia do
      // vencimento.
      const rotuloDataReal = (m.dataTransacaoReal && m.dataTransacaoReal !== m.data)
        ? `Comprado em ${dataBR(m.dataTransacaoReal)}`
        : "";
      const sublabels = [
        usaDescricaoComoTitulo ? `${m.nomeLancamento}${aRevisar ? " (a revisar)" : ""}` : "",
        m.categorizadoPor === "jev" ? "pelo Jev" : "",
        m.descricaoCompra,
        rotuloParcela,
        usaDescricaoComoTitulo ? "" : m.descricaoOrigem,
        rotuloDataReal
      ].filter(Boolean).map((s) => `<span class="sublabel">${esc(s)}</span>`).join("");
      return (
        `<tr class="linha-clicavel" data-abrir-mov="${m.id}">` +
        `<td>${dataBR(m.data)}${m.horaTransacaoReal ? `<span class="sublabel">${esc(m.horaTransacaoReal)}</span>` : ""}</td><td>${tituloPrincipal}${badgesNoTitulo}${sublabels}</td>` +
        `<td>${colunaBanco}</td>` +
        `<td><span class="badge-tipo ${m.tipo}">${rotuloTipo(m.tipo)}</span></td>` +
        `<td>${esc(m.categoria)}</td><td>${esc(m.responsavel || "")}</td><td class="num">${moeda(m.valor)}</td>` +
        `<td><span class="stamp ${m.pago ? "pago" : "pendente"}" data-alternar-pagamento="${m.id}" data-novo-pago="${!m.pago}">${m.pago ? "PAGO" : "PENDENTE"}</span></td></tr>`
      );
    }).join("");
    document.querySelectorAll("[data-abrir-mov]").forEach((tr) => {
      tr.addEventListener("click", () => abrirModalMovimentacao(tr.dataset.abrirMov));
    });
    document.querySelectorAll("[data-alternar-pagamento]").forEach((stamp) => {
      stamp.addEventListener("click", (e) => {
        e.stopPropagation();
        alternarPagamento(stamp.dataset.alternarPagamento, stamp.dataset.novoPago === "true");
      });
    });
  }

  const paginacao = document.getElementById("mov-paginacao");
  paginacao.innerHTML = filtradas.length ? (
    `<button class="btn btn-small" id="btn-mov-pag-anterior" ${STATE.paginaMov <= 1 ? "disabled" : ""}>‹ Anterior</button>` +
    `<span>Página ${STATE.paginaMov} de ${totalPaginasMov} — ${filtradas.length} movimentação(ões)</span>` +
    `<button class="btn btn-small" id="btn-mov-pag-proxima" ${STATE.paginaMov >= totalPaginasMov ? "disabled" : ""}>Próxima ›</button>`
  ) : "";
  const btnAnterior = document.getElementById("btn-mov-pag-anterior");
  if (btnAnterior) btnAnterior.addEventListener("click", () => { STATE.paginaMov--; renderMovimentacoes(); });
  const btnProxima = document.getElementById("btn-mov-pag-proxima");
  if (btnProxima) btnProxima.addEventListener("click", () => { STATE.paginaMov++; renderMovimentacoes(); });

  renderMovKpis(paraKpis, totalCartaoAberto);
}

// Editar De/Até na mão volta o "Período rápido" pra "Personalizado" — senão
// ficaria mostrando "Últimos 30 dias" com datas que você mudou à mão.
document.getElementById("mov-filtro-data-de").addEventListener("change", (e) => {
  STATE.filtroMovDataDe = e.target.value;
  document.getElementById("mov-filtro-periodo-rapido").value = "";
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("mov-filtro-data-ate").addEventListener("change", (e) => {
  STATE.filtroMovDataAte = e.target.value;
  document.getElementById("mov-filtro-periodo-rapido").value = "";
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("mov-filtro-periodo-rapido").addEventListener("change", (e) => {
  const dias = Number(e.target.value);
  if (!dias) return; // "Personalizado" — não mexe nas datas já escolhidas
  const hoje = new Date();
  const de = new Date(hoje);
  de.setDate(de.getDate() - (dias - 1));
  STATE.filtroMovDataDe = formatarDataISO(de);
  STATE.filtroMovDataAte = formatarDataISO(hoje);
  document.getElementById("mov-filtro-data-de").value = STATE.filtroMovDataDe;
  document.getElementById("mov-filtro-data-ate").value = STATE.filtroMovDataAte;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("mov-filtro-pago").addEventListener("change", (e) => {
  STATE.filtroMovPago = e.target.value;
  STATE.paginaMov = 1;
  renderMovimentacoes();
});
document.getElementById("btn-mov-todos-meses").addEventListener("click", () => {
  STATE.filtroMovDataDe = "";
  STATE.filtroMovDataAte = "";
  document.getElementById("mov-filtro-data-de").value = "";
  document.getElementById("mov-filtro-data-ate").value = "";
  document.getElementById("mov-filtro-periodo-rapido").value = "";
  STATE.paginaMov = 1;
  renderMovimentacoes();
});

function renderCartaoKpis() {
  let totalLimite = 0, totalUtilizado = 0;
  STATE.cartoes.forEach((c) => {
    totalLimite += Number(c.limiteTotal) || 0;
    totalUtilizado += calcularLimiteUtilizado(c.id);
  });
  const totalDisponivel = totalLimite - totalUtilizado;
  const faturaMesAtual = calcularFaturaMesAtual();
  document.getElementById("cartao-kpi-grid").innerHTML =
    kpiCard("Total a pagar este mês (todos os cartões)", moeda(faturaMesAtual), faturaMesAtual === 0) +
    kpiCard("Limite total (todos os cartões)", moeda(totalLimite), true) +
    kpiCard("Soma de parcelas ativas (todos os meses)", moeda(totalUtilizado), totalUtilizado === 0) +
    kpiCard("Disponível (todos os cartões)", moeda(totalDisponivel), totalDisponivel >= 0);
}

function renderCartoes() {
  const body = document.getElementById("cartoes-body");
  if (!STATE.cartoes.length) {
    body.innerHTML = '<tr><td colspan="8" class="empty">Nenhum cartão cadastrado ainda.</td></tr>';
  } else {
    body.innerHTML = STATE.cartoes.map((c) => {
      const utilizado = calcularLimiteUtilizado(c.id);
      const disponivel = (Number(c.limiteTotal) || 0) - utilizado;
      const faturaMes = calcularFaturaMesAtual(c.id);
      const ativo = c.ativo !== false;
      return (
        `<tr class="linha-clicavel" data-abrir-cartao="${c.id}"><td>${esc(c.nome)}</td><td class="num">${moeda(c.limiteTotal)}</td>` +
        `<td class="num">${moeda(utilizado)}</td><td class="num">${moeda(disponivel)}</td><td class="num">${moeda(faturaMes)}</td>` +
        `<td>dia ${c.diaFechamento}</td><td>dia ${c.diaVencimento}</td>` +
        `<td><span class="stamp ${ativo ? "ativo" : "inativo"}" data-alternar-cartao-ativo="${c.id}" data-novo-ativo="${!ativo}">${ativo ? "ATIVO" : "INATIVO"}</span></td></tr>`
      );
    }).join("");
    document.querySelectorAll("[data-abrir-cartao]").forEach((tr) => {
      tr.addEventListener("click", () => abrirModalEditarCartao(tr.dataset.abrirCartao));
    });
    document.querySelectorAll("[data-alternar-cartao-ativo]").forEach((stamp) => {
      stamp.addEventListener("click", (e) => {
        e.stopPropagation();
        alternarAtivoCartao(stamp.dataset.alternarCartaoAtivo, stamp.dataset.novoAtivo === "true");
      });
    });
  }
  preencherSelectCartoes();
  renderCartaoKpis();
}

async function alternarAtivoCartao(id, novoAtivo) {
  try {
    await updateDoc(doc(db, "cartoes", id), { ativo: novoAtivo });
  } catch (err) {
    mostrarToast("Não foi possível atualizar: " + err.message, true);
  }
}

function abrirModalEditarCartao(id) {
  const c = STATE.cartoes.find((x) => x.id === id);
  if (!c) return mostrarToast("Cartão não encontrado.", true);
  document.getElementById("edit-cartao-id").value = c.id;
  document.getElementById("edit-cartao-nome").value = c.nome;
  document.getElementById("edit-cartao-limite").value = c.limiteTotal;
  document.getElementById("edit-cartao-fechamento").value = c.diaFechamento;
  document.getElementById("edit-cartao-vencimento").value = c.diaVencimento;
  document.getElementById("edit-cartao-ativo").value = c.ativo !== false ? "true" : "false";
  document.getElementById("modal-editar-cartao").classList.add("active");
}
function fecharModalEditarCartao() {
  document.getElementById("modal-editar-cartao").classList.remove("active");
}
document.getElementById("btn-cancelar-edicao-cartao").addEventListener("click", fecharModalEditarCartao);
document.getElementById("modal-editar-cartao").addEventListener("click", (e) => {
  if (e.target.id === "modal-editar-cartao") fecharModalEditarCartao();
});

document.getElementById("btn-salvar-edicao-cartao").addEventListener("click", async () => {
  const id = document.getElementById("edit-cartao-id").value;
  const nome = document.getElementById("edit-cartao-nome").value.trim();
  const limiteTotal = Number(document.getElementById("edit-cartao-limite").value);
  const diaFechamento = Number(document.getElementById("edit-cartao-fechamento").value);
  const diaVencimento = Number(document.getElementById("edit-cartao-vencimento").value);
  const ativo = document.getElementById("edit-cartao-ativo").value === "true";
  if (!nome || !limiteTotal || !diaFechamento || !diaVencimento) return mostrarToast("Preencha todos os campos.", true);
  if (diaFechamento < 1 || diaFechamento > 31 || diaVencimento < 1 || diaVencimento > 31) {
    return mostrarToast("Dia de fechamento/vencimento inválido (1 a 31).", true);
  }
  try {
    await updateDoc(doc(db, "cartoes", id), { nome, limiteTotal, diaFechamento, diaVencimento, ativo });
    mostrarToast("Cartão atualizado!");
    fecharModalEditarCartao();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

document.getElementById("btn-excluir-cartao").addEventListener("click", async () => {
  const id = document.getElementById("edit-cartao-id").value;
  if (!(await confirmar("Excluir este cartão? Movimentações e compras já lançadas continuam existindo, só deixam de referenciar um cartão válido."))) return;
  try {
    await deleteDoc(doc(db, "cartoes", id));
    mostrarToast("Cartão excluído.");
    fecharModalEditarCartao();
  } catch (err) {
    mostrarToast("Não foi possível excluir: " + err.message, true);
  }
});

function preencherSelectCartoes() {
  const opcoesManuais = STATE.cartoes.map((c) => {
    const disponivel = (Number(c.limiteTotal) || 0) - calcularLimiteUtilizado(c.id);
    return `<option value="${c.id}">${esc(c.nome)} (disponível ${moeda(disponivel)})</option>`;
  }).join("");
  // Cartões via Open Finance também aparecem aqui — "disponível" vem direto
  // do banco (limiteDisponivel), não é calculado somando movimentações
  // como no cadastro manual.
  const opcoesOpenFinance = STATE.cartoesOpenFinance.map((c) => (
    `<option value="${c.id}">${esc(c.instituicao)} — ${esc(c.nome)} (disponível ${moeda(c.limiteDisponivel)})</option>`
  )).join("");
  const opcoes = opcoesManuais + opcoesOpenFinance;
  ["edit-compra-cartao", "qa-compra-cartao"].forEach((id) => {
    const sel = document.getElementById(id);
    if (!STATE.cartoes.length && !STATE.cartoesOpenFinance.length) {
      sel.innerHTML = '<option value="">Cadastre um cartão primeiro</option>';
      return;
    }
    const valorAtual = sel.value;
    sel.innerHTML = opcoes;
    if (valorAtual) sel.value = valorAtual;
  });
}

// Lista "achatada" de todo gasto já lançado no cartão (cada parcela de cada
// compra), pra corrigir rapidinho um erro de valor/data/responsável sem
// precisar ir até Movimentações e procurar. Reaproveita o mesmo modal de
// edição de movimentação (com o mesmo registro em Histórico).
function renderParcelasCartao() {
  const body = document.getElementById("parcelas-cartao-body");
  if (!body) return;
  const mapaCompra = {};
  STATE.comprasParceladas.forEach((c) => (mapaCompra[c.id] = c));

  // Cartão manual: linkado por cartaoId. Cartão Open Finance real (já
  // sincronizado do banco): não tem cartaoId, é identificado por
  // contaTipo "cartao" + conexaoId. As duas formas aparecem juntas aqui,
  // pra dar visão completa do que está ocupando o limite de cada cartão.
  // Sem exigir "conexaoId" junto do contaTipo: um registro de cartão que
  // perdeu (ou nunca teve) a conexão continua sendo um gasto de cartão e
  // precisa aparecer em algum lugar — exigir os dois já foi motivo de
  // movimentação sumir de todas as telas (ver renderPagamentosFatura).
  const parcelas = STATE.movimentacoes.filter((m) => m.cartaoId || m.contaTipo === "cartao");
  if (!parcelas.length) {
    body.innerHTML = '<tr><td colspan="6" class="empty">Nenhum gasto lançado no cartão ainda.</td></tr>';
    return;
  }
  const ordenadas = [...parcelas].sort((a, b) => (a.data < b.data ? 1 : -1));
  body.innerHTML = ordenadas.map((m) => {
    const compra = mapaCompra[m.compraParceladaId];
    const descricao = compra ? compra.descricao : (m.descricaoOrigem || "(compra excluída)");
    const cartaoNome = m.cartaoId
      ? ((buscarCartaoUnificado(m.cartaoId) || {}).nomeExibicao || "(excluído)")
      : `${m.instituicao || "Banco"} (Open Finance)`;
    return (
      `<tr class="linha-clicavel" data-abrir-mov="${m.id}"><td>${dataBR(m.data)}</td><td>${esc(descricao)}</td>` +
      `<td>${esc(cartaoNome)}</td><td>${esc(m.responsavel || "")}</td><td class="num">${moeda(m.valor)}</td>` +
      `<td><span class="stamp ${m.pago ? "pago" : "pendente"}" data-alternar-pagamento="${m.id}" data-novo-pago="${!m.pago}">${m.pago ? "PAGO" : "PENDENTE"}</span></td></tr>`
    );
  }).join("");
  body.querySelectorAll("[data-abrir-mov]").forEach((tr) => {
    tr.addEventListener("click", (e) => {
      if (e.target.closest("[data-alternar-pagamento]")) return;
      abrirModalMovimentacao(tr.dataset.abrirMov);
    });
  });
  body.querySelectorAll("[data-alternar-pagamento]").forEach((stamp) => {
    stamp.addEventListener("click", (e) => {
      e.stopPropagation();
      alternarPagamento(stamp.dataset.alternarPagamento, stamp.dataset.novoPago === "true");
    });
  });
}

// Pagamento de fatura (categoria "Débito Fatura"/"Saldo de Fatura" numa
// movimentação de CONTA, não de cartão): fica fora de Movimentações de
// propósito, senão o mesmo gasto seria contado duas vezes — uma na compra do
// cartão, outra no Pix que quita a fatura. Só que "fora de Movimentações"
// virou "fora de TODAS as telas": até 05/09/2026 esses registros eram
// gravados, entravam no saldo, e não apareciam em lugar nenhum — não dava
// pra ver, corrigir nem excluir. Esta tabela é onde eles moram agora.
function renderPagamentosFatura() {
  const body = document.getElementById("pagamentos-fatura-body");
  if (!body) return;
  const mapaLanc = mapaLancamentos();
  const conexoesAtivas = conexoesAtivasParaPessoal();
  const pagamentos = STATE.movimentacoes
    .filter((m) => movimentacaoVisivel(m, conexoesAtivas))
    .map((m) => ({ ...m, categoria: (mapaLanc[m.lancamentoId] || {}).categoria || "", nomeLancamento: (mapaLanc[m.lancamentoId] || {}).nome || "(excluído)" }))
    // Só as de conta: as que têm cartão de verdade já aparecem na tabela de
    // parcelas acima, não podem sair duplicadas aqui.
    .filter((m) => CATEGORIAS_FATURA_CARTAO.includes(m.categoria) && !m.cartaoId && m.contaTipo !== "cartao");

  if (!pagamentos.length) {
    body.innerHTML = '<tr><td colspan="6" class="empty">Nenhum pagamento de fatura lançado ainda.</td></tr>';
    return;
  }
  const ordenados = [...pagamentos].sort((a, b) => (a.data < b.data ? 1 : -1));
  body.innerHTML = ordenados.map((m) => (
    `<tr class="linha-clicavel" data-abrir-mov="${m.id}"><td>${dataBR(m.data)}</td><td>${esc(m.nomeLancamento)}</td>` +
    `<td>${esc(m.origem || "Manual")}</td><td>${esc(m.responsavel || "")}</td><td class="num">${moeda(m.valor)}</td>` +
    `<td><span class="stamp ${m.pago ? "pago" : "pendente"}" data-alternar-pagamento="${m.id}" data-novo-pago="${!m.pago}">${m.pago ? "PAGO" : "PENDENTE"}</span></td></tr>`
  )).join("");
  body.querySelectorAll("[data-abrir-mov]").forEach((tr) => {
    tr.addEventListener("click", (e) => {
      if (e.target.closest("[data-alternar-pagamento]")) return;
      abrirModalMovimentacao(tr.dataset.abrirMov);
    });
  });
  body.querySelectorAll("[data-alternar-pagamento]").forEach((stamp) => {
    stamp.addEventListener("click", (e) => {
      e.stopPropagation();
      alternarPagamento(stamp.dataset.alternarPagamento, stamp.dataset.novoPago === "true");
    });
  });
}

function renderComprasParceladas() {
  const body = document.getElementById("compras-body");
  if (!STATE.comprasParceladas.length) {
    body.innerHTML = '<tr><td colspan="7" class="empty">Nenhuma compra parcelada registrada ainda.</td></tr>';
    return;
  }
  // Data da compra manda (mais recente primeiro); no empate (mesma data),
  // desempata por ordem de cadastro (mais recém-lançada primeiro).
  const ordenadas = [...STATE.comprasParceladas].sort((a, b) => {
    if (a.dataCompra !== b.dataCompra) return a.dataCompra < b.dataCompra ? 1 : -1;
    return tsParaMillis(b.dataRegistro) - tsParaMillis(a.dataRegistro);
  });
  body.innerHTML = ordenadas.map((c) => {
    const numParcelas = Number(c.numParcelas) || 1;
    const valorTotal = Number(c.valorTotal) || 0;
    const valorParcela = arredondar2(valorTotal / numParcelas);
    return (
      `<tr class="linha-clicavel" data-abrir-compra="${c.id}"><td>${esc(c.descricao)}</td><td>${esc((buscarCartaoUnificado(c.cartaoId) || {}).nomeExibicao || "(excluído)")}</td><td>${esc(c.responsavel || "")}</td>` +
      `<td class="num">${moeda(valorTotal)}</td><td>${numParcelas}x</td>` +
      `<td class="num">${moeda(valorParcela)}</td><td>${dataBR(c.dataCompra)}</td></tr>`
    );
  }).join("");
  document.querySelectorAll("[data-abrir-compra]").forEach((tr) => {
    tr.addEventListener("click", () => abrirModalEditarCompra(tr.dataset.abrirCompra));
  });
}

function abrirModalEditarCompra(id) {
  const c = STATE.comprasParceladas.find((x) => x.id === id);
  if (!c) return mostrarToast("Compra não encontrada.", true);
  preencherSelectsLancamento();
  preencherSelectCartoes();
  preencherSelectsPessoa();
  document.getElementById("edit-compra-id").value = c.id;
  document.getElementById("edit-compra-cartao").value = c.cartaoId;
  definirComboLancamento("edit-compra-lancamento", c.lancamentoId);
  document.getElementById("edit-compra-descricao").value = c.descricao;
  garantirOpcaoPessoa("edit-compra-responsavel", c.responsavel || "");
  document.getElementById("edit-compra-valor").value = c.valorTotal;
  document.getElementById("edit-compra-parcelas").value = c.numParcelas;
  document.getElementById("edit-compra-data").value = c.dataCompra;

  const numParcelas = Number(c.numParcelas) || 1;
  const naoPagas = STATE.movimentacoes.filter((m) => m.compraParceladaId === id && m.pago !== true);
  const paidCount = numParcelas - naoPagas.length;
  const cartaoAtual = buscarCartaoUnificado(c.cartaoId);
  const ehCartaoOpenFinance = cartaoAtual && cartaoAtual.origemCartao === "openFinance";
  // Recalcular cronograma (dia de fechamento, limite) só existe pro
  // cadastro manual — cartão Open Finance trava esses campos sempre, não
  // só quando já paga tudo.
  const travar = !naoPagas.length || ehCartaoOpenFinance;
  ["edit-compra-cartao", "edit-compra-valor", "edit-compra-parcelas", "edit-compra-data"].forEach((elId) => {
    document.getElementById(elId).disabled = travar;
  });
  document.getElementById("edit-compra-info").textContent = ehCartaoOpenFinance
    ? "Cartão via Open Finance — cartão, valor, parcelas e data não são editáveis aqui (esses dados vêm do banco). Só descrição, lançamento e responsável podem ser alterados."
    : (travar
      ? "Todas as parcelas dessa compra já foram pagas — só descrição, lançamento e responsável ainda podem ser alterados."
      : `${paidCount} de ${numParcelas} parcela(s) já paga(s). Mudar cartão, valor, nº de parcelas ou data recalcula automaticamente só as ${naoPagas.length} parcela(s) ainda não paga(s) — as pagas não são tocadas.`);
  document.getElementById("modal-editar-compra").classList.add("active");
}
function fecharModalEditarCompra() {
  document.getElementById("modal-editar-compra").classList.remove("active");
}
document.getElementById("btn-cancelar-edicao-compra").addEventListener("click", fecharModalEditarCompra);
document.getElementById("modal-editar-compra").addEventListener("click", (e) => {
  if (e.target.id === "modal-editar-compra") fecharModalEditarCompra();
});

async function salvarEdicaoCompra(forcarRecalculo) {
  const id = document.getElementById("edit-compra-id").value;
  const cartaoId = document.getElementById("edit-compra-cartao").value;
  const lancamentoId = document.getElementById("edit-compra-lancamento").value;
  const descricao = document.getElementById("edit-compra-descricao").value.trim();
  const responsavel = document.getElementById("edit-compra-responsavel").value.trim();
  const valorTotal = Number(document.getElementById("edit-compra-valor").value);
  const numParcelas = Number(document.getElementById("edit-compra-parcelas").value);
  const dataCompra = document.getElementById("edit-compra-data").value;

  if (!descricao) return mostrarToast("A descrição não pode ficar em branco.", true);
  if (!lancamentoId) return mostrarToast("Selecione um lançamento.", true);
  if (!cartaoId) return mostrarToast("Selecione um cartão.", true);
  if (!valorTotal || valorTotal <= 0) return mostrarToast("Informe um valor total válido.", true);
  if (!numParcelas || numParcelas < 1 || numParcelas > 60) return mostrarToast("Número de parcelas inválido (1 a 60).", true);
  if (!dataCompra) return mostrarToast("Informe a data da compra.", true);

  const atual = STATE.comprasParceladas.find((x) => x.id === id);
  if (!atual) return mostrarToast("Compra não encontrada.", true);
  const cartao = buscarCartaoUnificado(cartaoId);
  if (!cartao) return mostrarToast("Cartão não encontrado.", true);
  if (cartao.origemCartao === "openFinance") {
    if (forcarRecalculo) return mostrarToast("Cartão via Open Finance não tem cronograma pra recalcular — quem controla isso é o próprio banco.", true);
    // Cartão/valor/parcelas/data ficam desabilitados na tela pra esse caso,
    // então só descrição/lançamento/responsável mudam — segue direto pro
    // caminho "não afeta cronograma" mais abaixo.
  }

  const parcelas = STATE.movimentacoes.filter((m) => m.compraParceladaId === id);
  const pagas = [...parcelas.filter((m) => m.pago === true)].sort((a, b) => (a.data < b.data ? -1 : 1));
  const naoPagas = [...parcelas.filter((m) => m.pago !== true)].sort((a, b) => (a.data < b.data ? -1 : 1));
  const paidCount = pagas.length;
  const somaPagas = arredondar2(pagas.reduce((s, m) => s + (Number(m.valor) || 0), 0));

  const valorTotalAtual = arredondar2(Number(atual.valorTotal) || 0);
  const numParcelasAtual = Number(atual.numParcelas) || 1;
  const afetaCronograma =
    forcarRecalculo ||
    cartaoId !== atual.cartaoId ||
    dataCompra !== atual.dataCompra ||
    numParcelas !== numParcelasAtual ||
    arredondar2(valorTotal) !== valorTotalAtual;

  if (afetaCronograma) {
    if (!naoPagas.length) {
      return mostrarToast(
        forcarRecalculo
          ? "Todas as parcelas dessa compra já foram pagas — não há mais nada pra recalcular."
          : "Todas as parcelas já foram pagas — cartão, valor, parcelas e data não podem mais ser ajustados.",
        true
      );
    }
    if (numParcelas < paidCount) {
      return mostrarToast(`Já foram pagas ${paidCount} parcela(s) — o número de parcelas não pode ser menor que isso.`, true);
    }
    if (arredondar2(valorTotal - somaPagas) < 0) {
      return mostrarToast(`O valor total não pode ser menor que o já pago (${moeda(somaPagas)}).`, true);
    }
  }

  const alteracoes = [];
  if (atual.descricao !== descricao) alteracoes.push({ campo: "Descrição", antes: atual.descricao, depois: descricao });
  if ((atual.responsavel || "") !== responsavel) alteracoes.push({ campo: "Responsável", antes: atual.responsavel || "—", depois: responsavel || "—" });
  if (arredondar2(valorTotal) !== valorTotalAtual) alteracoes.push({ campo: "Valor total", antes: moeda(valorTotalAtual), depois: moeda(valorTotal) });
  if (numParcelas !== numParcelasAtual) alteracoes.push({ campo: "Nº de parcelas", antes: String(numParcelasAtual), depois: String(numParcelas) });
  if (atual.dataCompra !== dataCompra) alteracoes.push({ campo: "Data da compra", antes: dataBR(atual.dataCompra), depois: dataBR(dataCompra) });
  const mapaLanc = mapaLancamentos();
  const mapaCartao = {};
  STATE.cartoes.forEach((c) => (mapaCartao[c.id] = c));
  if (atual.cartaoId !== cartaoId) {
    alteracoes.push({ campo: "Cartão", antes: (mapaCartao[atual.cartaoId] || {}).nome || "(excluído)", depois: cartao.nome });
  }
  if (atual.lancamentoId !== lancamentoId) {
    alteracoes.push({ campo: "Lançamento", antes: (mapaLanc[atual.lancamentoId] || {}).nome || "(excluído)", depois: (mapaLanc[lancamentoId] || {}).nome || "(excluído)" });
  }

  if (!alteracoes.length && !forcarRecalculo) {
    mostrarToast("Nenhuma alteração encontrada — os dados já eram esses.");
    fecharModalEditarCompra();
    return;
  }
  if (!alteracoes.length && forcarRecalculo) {
    alteracoes.push({ campo: "Parcelas", antes: "—", depois: "Recalculadas manualmente com os dados atuais" });
  }

  // Se algo que afeta o cronograma mudou (cartão, valor, nº de parcelas ou
  // data), checa se o novo valor restante cabe no limite do cartão de
  // destino — descontando as parcelas não pagas desta própria compra, que
  // serão substituídas (senão o limite delas contaria em dobro).
  if (afetaCronograma) {
    const valorRestante = arredondar2(valorTotal - somaPagas);
    const naoPagasNoCartaoDestino = naoPagas
      .filter((m) => String(m.cartaoId) === String(cartaoId))
      .reduce((s, m) => s + (Number(m.valor) || 0), 0);
    const limiteDisponivel = (Number(cartao.limiteTotal) || 0) - (calcularLimiteUtilizado(cartaoId) - naoPagasNoCartaoDestino);
    if (valorRestante > limiteDisponivel) {
      return mostrarToast("Limite insuficiente nesse cartão. Disponível: " + moeda(limiteDisponivel), true);
    }
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "comprasParceladas", id), { cartaoId, lancamentoId, descricao, responsavel, valorTotal, numParcelas, dataCompra });

    if (afetaCronograma) {
      // Apaga só as parcelas ainda não pagas e recria a partir da posição
      // seguinte à última já paga, usando a mesma regra de fechamento da
      // criação (calcularCicloInicial + calcularProximoVencimento).
      naoPagas.forEach((m) => batch.delete(doc(db, "movimentacoes", m.id)));

      const parcelasRestantes = numParcelas - paidCount;
      const valorRestante = arredondar2(valorTotal - somaPagas);
      const valorPorParcela = arredondar2(valorRestante / parcelasRestantes);
      const ciclo = calcularCicloInicial(dataCompra, Number(cartao.diaFechamento));

      for (let i = paidCount; i < numParcelas; i++) {
        const mesRef = new Date(ciclo.ano, ciclo.mes + i, 1);
        const vencimento = calcularProximoVencimento(cartao.diaVencimento, mesRef);
        const idxRestante = i - paidCount;
        const valorDaParcela = idxRestante === parcelasRestantes - 1
          ? arredondar2(valorRestante - valorPorParcela * (parcelasRestantes - 1))
          : valorPorParcela;
        const movRef = doc(collection(db, "movimentacoes"));
        batch.set(movRef, {
          lancamentoId, data: vencimento, valor: valorDaParcela, pago: false, responsavel,
          origem: `Cartao ${i + 1}/${numParcelas}`, cartaoId, compraParceladaId: id, createdAt: serverTimestamp()
        });
      }
      // Parcelas já pagas continuam com data/valor intactos (viraram
      // histórico) — só atualiza responsável e o rótulo "i/numParcelas",
      // já que o total de parcelas pode ter mudado.
      pagas.forEach((m, idx) => {
        const dadosMov = { origem: `Cartao ${idx + 1}/${numParcelas}` };
        if ((m.responsavel || "") !== responsavel) dadosMov.responsavel = responsavel;
        batch.update(doc(db, "movimentacoes", m.id), dadosMov);
      });
    } else {
      // Nada que afete o cronograma mudou — só propaga responsável.
      parcelas.forEach((m) => {
        if ((m.responsavel || "") !== responsavel) {
          batch.update(doc(db, "movimentacoes", m.id), { responsavel });
        }
      });
    }

    const nomeLanc = (mapaLanc[lancamentoId] || {}).nome || "(excluído)";
    alteracoes.forEach((a) => {
      const histRef = doc(collection(db, "historico"));
      batch.set(histRef, {
        lancamentoId, nomeLancamento: `${nomeLanc} (compra: ${descricao})`, campo: a.campo,
        valorAnterior: String(a.antes), valorNovo: String(a.depois),
        tipoAlteracao: "Edição de compra no cartão", dataHora: serverTimestamp()
      });
    });

    await batch.commit();
    mostrarToast(
      forcarRecalculo
        ? "Parcelas recalculadas com os dados atuais."
        : `Compra atualizada (${alteracoes.length} campo(s) alterado(s))${afetaCronograma ? " — parcelas recalculadas" : ""}.`
    );
    fecharModalEditarCompra();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
}

document.getElementById("btn-salvar-edicao-compra").addEventListener("click", () => salvarEdicaoCompra(false));
document.getElementById("btn-recalcular-compra").addEventListener("click", async () => {
  if (!(await confirmar("Recalcular as parcelas ainda não pagas desta compra com os dados atuais? Útil se elas foram criadas antes de algum ajuste na regra do sistema.", { textoConfirmar: "Recalcular" }))) return;
  salvarEdicaoCompra(true);
});

document.getElementById("btn-excluir-compra").addEventListener("click", async () => {
  const id = document.getElementById("edit-compra-id").value;
  if (!(await confirmar("Excluir esta compra? As parcelas ainda não pagas serão removidas de Movimentações. Parcelas já pagas continuam registradas."))) return;
  try {
    const parcelasNaoPagas = STATE.movimentacoes.filter((m) => m.compraParceladaId === id && m.pago !== true);
    for (const p of parcelasNaoPagas) {
      await deleteDoc(doc(db, "movimentacoes", p.id));
    }
    await deleteDoc(doc(db, "comprasParceladas", id));
    mostrarToast(`Compra excluída (${parcelasNaoPagas.length} parcela(s) pendente(s) removida(s)).`);
    fecharModalEditarCompra();
  } catch (err) {
    mostrarToast("Não foi possível excluir: " + err.message, true);
  }
});

/* ══════════════ CONEXÕES BANCÁRIAS (Open Finance via Pluggy — só leitura) ══════════════
 *
 * Escopo desta integração: importar transações/saldos do banco PRA DENTRO
 * do app, como movimentações normais. Não existe (e não deve ser criado)
 * nenhum caminho de código aqui que iniciе pagamento, transferência, PIX ou
 * qualquer outra ação que mexa em dinheiro de verdade — é leitura, ponto.
 *
 * O app.js nunca guarda nem vê clientId/clientSecret da Pluggy: ele só
 * conversa com o Code.gs (Apps Script Web App, URL em PLUGGY_PROXY_URL),
 * que é quem tem as credenciais (Script Properties) e fala com a API da
 * Pluggy. O widget "Pluggy Connect" (carregado no index.html) é quem
 * mostra a tela de login do banco — dentro do iframe controlado pela
 * própria Pluggy, este app nunca vê usuário/senha do banco.
 */

// Chama o proxy (Code.gs) com uma ação e devolve a resposta já validada.
// "tempoMs" (opcional) desiste da chamada depois desse tempo — usado no Jev,
// que não pode segurar a sincronização se a TypeSafe estiver lenta.
async function chamarProxyPluggy(body, tempoMs) {
  if (!PLUGGY_PROXY_URL || PLUGGY_PROXY_URL.startsWith("COLE_AQUI")) {
    throw new Error("Configure PLUGGY_PROXY_URL em firebase-init.js primeiro (veja o README).");
  }
  const controle = tempoMs ? new AbortController() : null;
  const timer = controle ? setTimeout(() => controle.abort(), tempoMs) : null;
  const resp = await fetch(PLUGGY_PROXY_URL, {
    method: "POST",
    body: JSON.stringify(body),
    signal: controle ? controle.signal : undefined
  }).then((r) => r.json()).finally(() => { if (timer) clearTimeout(timer); });
  if (!resp || resp.ok === false) {
    throw new Error((resp && resp.erro) || "Erro na integração bancária.");
  }
  return resp;
}

function renderConexoes() {
  const grid = document.getElementById("conexoes-grid");
  if (!grid) return;
  if (!STATE.conexoesBancarias.length) {
    grid.innerHTML = '<div class="empty">Nenhum banco conectado ainda. Clique em "+ Conectar novo banco" pra começar.</div>';
    return;
  }
  const ordenadas = [...STATE.conexoesBancarias].sort((a, b) => tsParaMillis(b.createdAt) - tsParaMillis(a.createdAt));
  grid.innerHTML = ordenadas.map((c) => {
    const statusClasse = c.status === "conectado" ? "conectado" : (c.status === "reconexao_necessaria" ? "reconexao" : "erro");
    const statusTexto = c.status === "conectado" ? "CONECTADO" : (c.status === "reconexao_necessaria" ? "RECONEXÃO NECESSÁRIA" : "ERRO");
    const ultimaSinc = c.ultimaSincronizacao ? fmtDataHora(c.ultimaSincronizacao) : "nunca sincronizado";
    const incluido = c.ativoParaPessoal !== false;
    return (
      `<div class="conexao-card${incluido ? "" : " conexao-oculta"}">` +
      `<div class="conexao-topo"><h3>${esc(c.instituicao || "Banco")}</h3><span class="stamp ${statusClasse}">${statusTexto}</span></div>` +
      `<div class="conexao-info">Última sincronização: ${esc(ultimaSinc)}</div>` +
      `<label class="conexao-toggle"><input type="checkbox" data-alternar-inclusao-pessoal="${c.id}" data-novo-valor="${!incluido}" ${incluido ? "checked" : ""}> Incluir no uso pessoal (Dashboard e Movimentações)</label>` +
      `<button class="btn btn-primary" data-sincronizar-conexao="${c.id}"><span class="ico">${ICONS.atualizar}</span>Sincronizar agora</button>` +
      `</div>`
    );
  }).join("");
  grid.querySelectorAll("[data-sincronizar-conexao]").forEach((btn) => {
    btn.addEventListener("click", () => sincronizarConexao(btn.dataset.sincronizarConexao));
  });
  grid.querySelectorAll("[data-alternar-inclusao-pessoal]").forEach((chk) => {
    chk.addEventListener("change", async () => {
      try {
        await updateDoc(doc(db, "conexoesBancarias", chk.dataset.alternarInclusaoPessoal), { ativoParaPessoal: chk.dataset.novoValor === "true" });
      } catch (err) {
        mostrarToast("Não foi possível salvar: " + err.message, true);
      }
    });
  });
}

// Cartões descobertos via Open Finance — só leitura (espelho do que o banco
// reporta a cada sincronização). Diferente do cadastro manual de cartões
// (aba "Cartão de Crédito" acima), aqui não existe dia de
// fechamento/vencimento fixo escolhido pelo usuário nem controle de
// parcelas feito pelo app — quem calcula tudo isso é o próprio banco.
function renderCartoesOpenFinance() {
  const grid = document.getElementById("cartoes-of-grid");
  if (grid) {
    if (!STATE.cartoesOpenFinance.length) {
      grid.innerHTML = '<div class="empty">Nenhum cartão encontrado via Open Finance ainda — sincronize uma conexão bancária que tenha cartão de crédito.</div>';
    } else {
      const ordenados = [...STATE.cartoesOpenFinance].sort((a, b) => (a.instituicao || "").localeCompare(b.instituicao || "", "pt-BR"));
      grid.innerHTML = ordenados.map((c) => {
        const pctUtilizado = c.limiteTotal > 0 ? Math.min(100, Math.max(0, (c.limiteUtilizado / c.limiteTotal) * 100)) : 0;
        const diaFechamento = diaFechamentoEfetivoOF(c);
        const diaVencimento = diaVencimentoEfetivoOF(c);
        const rotuloFechamento = diaFechamento ? `dia ${diaFechamento}${c.diaFechamentoManual ? " (configurado por você)" : ""}` : "não informado";
        const rotuloVencimento = diaVencimento ? `dia ${diaVencimento}${c.diaVencimentoManual ? " (configurado por você)" : ""}` : "não informado";
        return (
          `<div class="conexao-card">` +
          `<div class="conexao-topo"><h3>${esc(c.instituicao)} — ${esc(c.nome)}</h3>${c.bandeira ? `<span class="badge-tipo Saida">${esc(c.bandeira)}</span>` : ""}</div>` +
          `<div class="plano-progresso-barra"><div class="plano-progresso-fill" style="width:${pctUtilizado}%"></div></div>` +
          `<div class="plano-progresso-legenda"><span class="pct">${pctUtilizado.toFixed(0)}% utilizado</span><span>${moeda(c.limiteUtilizado)} de ${moeda(c.limiteTotal)}</span></div>` +
          `<div class="conexao-info" style="margin-top:10px;">Disponível: <strong>${moeda(c.limiteDisponivel)}</strong></div>` +
          `<div class="conexao-info">Fechamento: ${rotuloFechamento} · Vencimento: ${rotuloVencimento}</div>` +
          `<div class="conexao-info">Atualizado em: ${c.ultimaSincronizacao ? fmtDataHora(c.ultimaSincronizacao) : "—"}</div>` +
          `<button class="btn-small" style="margin-top:8px;" data-configurar-ciclo="${c.id}"><span class="ico">${ICONS.lapis}</span>Configurar dia de fechamento/vencimento</button>` +
          `</div>`
        );
      }).join("");
      grid.querySelectorAll("[data-configurar-ciclo]").forEach((btn) => {
        btn.addEventListener("click", () => abrirModalConfigurarCicloOF(btn.dataset.configurarCiclo));
      });
    }
  }
  // Também aparecem como opção no formulário "Nova compra parcelada" — sem
  // isso, um cartão Open Finance novo só ficaria selecionável depois de
  // abrir alguma outra tela que chame preencherSelectCartoes() por acaso.
  preencherSelectCartoes();
}

// Garante que existe um lançamento genérico "Importado do banco" pro tipo
// pedido (Entrada ou Saída) — reaproveita se já existe um com esse nome E
// esse tipo, senão cria. É pra onde vão transações importadas sem categoria
// própria; o usuário edita a movimentação normalmente depois pra recategorizar.
async function garantirLancamentoImportado(tipo) {
  const nome = "Importado do banco";
  const existente = STATE.lancamentos.find((l) => l.nome === nome && l.tipo === tipo);
  if (existente) return existente.id;
  const ref = await addDoc(collection(db, "lancamentos"), {
    nome, tipo, categoria: "Open Finance (a revisar)", createdAt: serverTimestamp()
  });
  return ref.id;
}

// Busca contas + transações (últimos 90 dias) de uma conexão, ignora o que
// já foi importado antes (dedupe por pluggyTransactionId) e grava o resto
// em lote como movimentações normais.

// A Pluggy manda um campo "type" (DEBIT/CREDIT) que é o sinal confiável de
// verdade — pro CARTÃO, o sinal do valor vem invertido em relação à conta
// bancária (uma compra chega com valor positivo, um pagamento/estorno chega
// negativo), então usar só o sinal do valor classifica compra como Entrada
// e pagamento como Saída, errado. Guarda o sinal do valor como reserva só
// pro caso raro de vir sem o campo "type".
function tipoTransacaoPluggy(t) {
  const valor = Number(t.amount) || 0;
  return t.type ? (t.type === "CREDIT" ? "Entrada" : "Saida") : (valor < 0 ? "Saida" : "Entrada");
}

// Jev (TypeSafe), segunda tentativa depois das regras aprendidas: pras
// transações novas que nenhuma regra pega, pergunta ao Jev qual lançamento
// é (opções = lançamentos do mesmo tipo já usados, contexto = descrição,
// valor e as suas classificações anteriores da mesma descrição). Devolve
// Map pluggyTransactionId -> {aplicar, sugestao} (ver decidirJev em
// jev.js). Qualquer falha (Code.gs antigo sem a ação, chave não
// configurada, TypeSafe fora do ar, demora) só marca "indisponivel": a
// sincronização segue exatamente como era antes do Jev.
const JEV_LOTE = 25;
const JEV_TEMPO_MS = 30000;
async function classificarComJev(novas) {
  const resultados = new Map();
  const mapaLanc = mapaLancamentos();
  const opcoesPorTipo = {};
  const itens = [];
  for (const t of novas) {
    const valor = Number(t.amount) || 0;
    const chave = chaveCategorizador(t);
    if (chave && encontrarRegraAplicavel(chave, valor)) continue;
    const tipo = tipoTransacaoPluggy(t);
    if (!opcoesPorTipo[tipo]) opcoesPorTipo[tipo] = opcoesParaJev(STATE.lancamentos, tipo, STATE.movimentacoes);
    const opcoes = opcoesPorTipo[tipo];
    if (!opcoes.length) continue;
    const historico = historicoDaChave(STATE.movimentacoes, chave, mapaLanc);
    const instante = t.date ? new Date(t.date) : null;
    const pedido = montarPedidoJev({
      descricao: t.description || t.descriptionRaw || "", valor, tipo, contaTipo: t._contaTipo || "banco",
      data: instante ? formatarDataISO(instante) : "",
      hora: instante ? `${String(instante.getHours()).padStart(2, "0")}:${String(instante.getMinutes()).padStart(2, "0")}` : "",
      estabelecimento: t.merchant ? (t.merchant.businessName || t.merchant.name || "") : "",
      categoriaBanco: t.category || ""
    }, opcoes, historico);
    itens.push({ id: t.id, historico, ids: opcoes.map((o) => o.id), pedido });
  }
  try {
    for (let i = 0; i < itens.length; i += JEV_LOTE) {
      const lote = itens.slice(i, i + JEV_LOTE);
      const resp = await chamarProxyPluggy({ action: "classificarJev", pedidos: lote.map((x) => x.pedido) }, JEV_TEMPO_MS);
      const respostas = resp.respostas || [];
      lote.forEach((x, k) => resultados.set(x.id, decidirJev(lerRespostaJev(respostas[k], x.ids), x.historico)));
    }
    return { resultados, indisponivel: false };
  } catch (err) {
    console.warn("Jev indisponível, seguindo sem ele:", err);
    return { resultados, indisponivel: true };
  }
}
// Chave usada pra "lembrar" como uma transação foi categorizada da última
// vez — prioriza o CNPJ do estabelecimento (mais confiável, quando a
// Pluggy manda) e cai pra descrição normalizada quando não tem CNPJ (ex:
// Pix, boleto). Ver garantirRegraCategorizacao() e a seção de regras.
function chaveCategorizador(t) {
  if (t.merchant && t.merchant.cnpj) return "cnpj:" + t.merchant.cnpj;
  const desc = String(t.description || t.descriptionRaw || "").trim().toUpperCase();
  return desc ? "desc:" + desc : null;
}

// Pix pessoa-física não tem CNPJ, então a "chave" cai pra descrição — que é
// sempre a mesma pro mesmo destinatário (ex: "Pix enviado Paola..."), não
// importa se foi academia, Uber ou qualquer outra coisa. Pra não categorizar
// tudo igual, uma regra de descrição ("desc:") só é aplicada se o valor da
// transação bater (com tolerância) com o valor que ensinou a regra —
// permitindo várias regras pra mesma pessoa, uma por "motivo" típico.
// Regras de CNPJ (loja/estabelecimento) continuam valendo pra qualquer
// valor, como sempre — lá o CNPJ já é sinal suficiente.
function valorDentroDaTolerancia(valorReferencia, valor) {
  if (valorReferencia == null) return true;
  const margem = Math.max(5, Math.abs(valorReferencia) * 0.2);
  return Math.abs(Math.abs(Number(valor) || 0) - Math.abs(valorReferencia)) <= margem;
}

// Acha a regra aplicável pra essa chave+valor (usado durante a
// sincronização pra decidir se categoriza sozinho ou deixa "a revisar").
function encontrarRegraAplicavel(chave, valor) {
  if (!chave) return null;
  const candidatas = STATE.regrasCategorizacaoOF.filter((r) => r.chave === chave);
  if (!candidatas.length) return null;
  if (chave.startsWith("cnpj:")) return candidatas[0];
  const matchPorValor = candidatas.find((r) => r.valorReferencia != null && valorDentroDaTolerancia(r.valorReferencia, valor));
  if (matchPorValor) return matchPorValor;
  // Regra "curinga" (sem valorReferencia, de antes dessa checagem de valor
  // existir) — só confia nela se for a ÚNICA regra que essa chave já teve,
  // ou seja, nunca apareceu ambiguidade real (outro motivo/valor) ainda.
  if (candidatas.length === 1 && candidatas[0].valorReferencia == null) return candidatas[0];
  return null;
}

// Cria ou atualiza a regra "essa chave sempre vira esse lançamento" — chamado
// quando o usuário categoriza manualmente uma transação importada (pra
// aprender a regra nova). "descricaoExemplo" é só texto de apoio pra
// reconhecer a regra depois na planilha administrativa. "valor" (pra chaves
// de descrição/Pix) vira o "valor típico" que identifica esse motivo
// específico — sem ele, qualquer Pix pra mesma pessoa cairia na mesma regra.
async function garantirRegraCategorizacao(chave, lancamentoId, descricaoExemplo, valor) {
  if (!chave || !lancamentoId) return;
  const ehCnpj = chave.startsWith("cnpj:");
  const valorReferencia = ehCnpj ? null : arredondar2(Math.abs(Number(valor) || 0));
  const candidatas = STATE.regrasCategorizacaoOF.filter((r) => r.chave === chave);
  const existente = ehCnpj
    ? candidatas[0]
    : candidatas.find((r) => r.valorReferencia != null && valorDentroDaTolerancia(r.valorReferencia, valorReferencia));
  if (existente) {
    if (existente.lancamentoId === lancamentoId && existente.valorReferencia === valorReferencia) return;
    await updateDoc(doc(db, "regrasCategorizacaoOF", existente.id), { lancamentoId, valorReferencia, descricaoExemplo: descricaoExemplo || existente.descricaoExemplo, atualizadoEm: serverTimestamp() });
    return;
  }
  await addDoc(collection(db, "regrasCategorizacaoOF"), { chave, lancamentoId, valorReferencia, descricaoExemplo: descricaoExemplo || "", atualizadoEm: serverTimestamp() });
  // Se já existia(m) regra(s) "curinga" pra essa mesma chave (de antes dessa
  // checagem de valor existir), faz backfill do valor típico delas usando o
  // histórico — assim o motivo que já funcionava certo antes (ex: Academia
  // sempre ~R$80) continua sendo categorizado sozinho depois que a
  // ambiguidade é descoberta, em vez de virar "a revisar" à toa.
  if (!ehCnpj) {
    const curingas = candidatas.filter((r) => r.valorReferencia == null && r.lancamentoId !== lancamentoId);
    for (const r of curingas) {
      const historico = STATE.movimentacoes.filter((m) => m.chaveCategorizador === chave && m.lancamentoId === r.lancamentoId);
      if (historico.length) {
        const media = arredondar2(historico.reduce((s, m) => s + Math.abs(Number(m.valor) || 0), 0) / historico.length);
        await updateDoc(doc(db, "regrasCategorizacaoOF", r.id), { valorReferencia: media, atualizadoEm: serverTimestamp() });
      }
    }
  }
}

// Procura uma movimentação PENDENTE (não paga, ainda não vinda do banco —
// ou seja, lançada manualmente ou por um custo recorrente) do mesmo
// lançamento, com data próxima da transação real (até 7 dias de diferença).
// É o que evita duplicar: em vez de criar uma segunda linha quando o Pix da
// conta de energia cai no banco, o sistema atualiza a que você já tinha
// lançado. "pendentesConsumidos" evita casar duas transações novas com o
// mesmo pendente na mesma sincronização.
function encontrarPendenteParaConciliar(lancamentoId, dataTransacaoStr, pendentesConsumidos) {
  const dataTransacao = parseDataLocal(dataTransacaoStr);
  let melhor = null;
  let menorDiferenca = 8; // dias — fora dessa janela não conta como conciliável
  STATE.movimentacoes.forEach((m) => {
    if (m.origem === "Open Finance") return;
    if (m.pago === true) return;
    if (m.lancamentoId !== lancamentoId) return;
    if (pendentesConsumidos.has(m.id)) return;
    const diferencaDias = Math.abs((parseDataLocal(m.data) - dataTransacao) / 86400000);
    if (diferencaDias <= 7 && diferencaDias < menorDiferenca) {
      melhor = m;
      menorDiferenca = diferencaDias;
    }
  });
  return melhor;
}

// Tira o "N/M" do final da descrição (ex: "SHOPEE *AGAUTO 12/12" vira
// "SHOPEE *AGAUTO") — usado pra agrupar as parcelas da mesma compra, já
// que a Pluggy não manda um identificador único de compra parcelada.
function baseDescricaoParcela(descricao) {
  // Bancos às vezes mandam a mesma compra com espaçamento diferente entre
  // as parcelas (ex: "Shopee *Agauto 11/12" vs "SHOPEE      *AGAUTO
  // 12/12") — colapsa espaços múltiplos em um só antes de comparar, senão
  // o agrupamento não reconhece que é a mesma compra.
  return String(descricao || "")
    .replace(/\s*\d{1,2}\s*\/\s*\d{1,2}\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

// Chave que agrupa todas as parcelas da MESMA compra parcelada: mesma
// conta + mesma descrição-base + mesmo valor de parcela + mesmo total de
// parcelas. Diferente de chaveCategorizador (que muda a cada parcela
// porque o texto "N/M" muda).
function chaveGrupoParcelamento(t, meta) {
  const base = baseDescricaoParcela(t.description || t.descriptionRaw);
  if (!base) return null;
  return [t.accountId, base, Math.abs(arredondar2(Number(t.amount) || 0)), meta.totalInstallments].join("|");
}

// Procura uma "previsão" (parcela futura já criada por uma sincronização
// anterior, ainda não confirmada pelo banco) que corresponda exatamente a
// esse número de parcela dessa compra — é o caso mais preciso de
// conciliação (usa o agrupamento de parcelamento, não o lançamento).
function encontrarPrevisaoParaConciliar(grupoParcelamento, parcelaAtual, pendentesConsumidos) {
  return STATE.movimentacoes.find((m) =>
    m.previsao === true && m.grupoParcelamento === grupoParcelamento &&
    m.parcelaAtual === parcelaAtual && !pendentesConsumidos.has(m.id)
  ) || null;
}

// Gera as parcelas FUTURAS (ainda não pagas) de uma compra parcelada
// detectada no Open Finance — o banco só manda a transação que já
// aconteceu, então sem isso as parcelas seguintes nunca apareceriam em
// Movimentações antes de acontecerem de verdade (diferente do cadastro
// manual de cartão, que já cria todas de uma vez). Cada previsão vira uma
// movimentação PENDENTE normal; quando a parcela real chegar num sync
// futuro, encontrarPrevisaoParaConciliar() casa com ela em vez de duplicar.
// "marcaJev" (opcional): quando a parcela que chegou foi categorizada pelo
// Jev, as futuras herdam a marca, pra aparecerem no filtro "pelo Jev".
function gerarPrevisoesFuturas(batch, t, meta, grupoParcelamento, lancamentoId, conexaoId, conexao, contaTipo, jaExistentesOuCriadas, dataVencimentoBase, marcaJev) {
  const valorParcela = Math.abs(arredondar2(Number(t.amount) || 0));
  const base = baseDescricaoParcela(t.description || t.descriptionRaw);
  // Soma os meses a partir da data de VENCIMENTO desta parcela (não da
  // data da compra) — assim as parcelas futuras também caem certinho no
  // dia de vencimento da fatura, não no dia em que a compra aconteceu.
  const dataBaseTransacao = parseDataLocal(dataVencimentoBase || (t.date ? formatarDataISO(new Date(t.date)) : formatarDataISO(new Date())));
  for (let n = meta.installmentNumber + 1; n <= meta.totalInstallments; n++) {
    const marcador = grupoParcelamento + "#" + n;
    if (jaExistentesOuCriadas.has(marcador)) continue;
    jaExistentesOuCriadas.add(marcador);
    const dataFutura = new Date(dataBaseTransacao);
    dataFutura.setMonth(dataFutura.getMonth() + (n - meta.installmentNumber));
    const movRef = doc(collection(db, "movimentacoes"));
    batch.set(movRef, {
      lancamentoId, data: formatarDataISO(dataFutura), valor: valorParcela, pago: false,
      responsavel: "", origem: "Open Finance", cartaoId: null, compraParceladaId: null,
      pluggyTransactionId: null, conexaoId, instituicao: conexao.instituicao || "Banco", contaTipo,
      revisado: true, previsao: true, descricaoOrigem: `${base} ${n}/${meta.totalInstallments}`,
      chaveCategorizador: null, grupoParcelamento, parcelaAtual: n, parcelaTotal: meta.totalInstallments,
      valorTotalCompra: meta.totalAmount != null ? Number(meta.totalAmount) : null, ...(marcaJev || {}), createdAt: serverTimestamp()
    });
  }
}

// Cria ou atualiza o registro do cartão em cartoesOpenFinance a partir dos
// dados que a própria Pluggy devolve pra uma conta type "CREDIT" — é só
// leitura/espelho do banco, por isso não tem os campos de dia de
// fechamento/vencimento fixos do cadastro manual de cartões (aqui a data
// de fechamento/vencimento já vem calculada pelo banco a cada sincronização).
// Devolve o cartão OF já mesclado (dados frescos do banco + os campos
// manuais que o usuário configurou, se houver — diaFechamentoManual e
// diaVencimentoManual nunca são escritos aqui, então updateDoc não mexe
// neles). É esse retorno que sincronizarConexao usa pra calcular a data de
// vencimento de cada transação, sem depender do STATE (que só atualiza de
// forma reativa, um pouco depois da escrita).
async function sincronizarCartaoOpenFinance(conexaoId, conexao, conta) {
  const cd = conta.creditData || {};
  const limiteTotal = Number(cd.creditLimit) || 0;
  const limiteUtilizado = Number(conta.balance) || 0;
  const limiteDisponivel = cd.availableCreditLimit != null ? Number(cd.availableCreditLimit) : arredondar2(limiteTotal - limiteUtilizado);
  const dados = {
    conexaoId, instituicao: conexao.instituicao || "Banco", accountId: conta.id,
    nome: conta.marketingName || conta.name || "Cartão", bandeira: cd.brand || "",
    limiteTotal, limiteUtilizado, limiteDisponivel,
    dataFechamento: cd.balanceCloseDate || null, dataVencimento: cd.balanceDueDate || null,
    ultimaSincronizacao: serverTimestamp()
  };
  const existente = STATE.cartoesOpenFinance.find((c) => c.accountId === conta.id);
  if (existente) {
    await updateDoc(doc(db, "cartoesOpenFinance", existente.id), dados);
    return { ...existente, ...dados, id: existente.id };
  } else {
    const ref = await addDoc(collection(db, "cartoesOpenFinance"), dados);
    return { ...dados, id: ref.id, diaFechamentoManual: null, diaVencimentoManual: null };
  }
}

// Descobre o dia de fechamento/vencimento efetivo de um cartão Open
// Finance: prioriza o que o USUÁRIO configurou manualmente (mais
// confiável, já que o banco costuma não informar isso via Open Finance);
// senão, tenta extrair o dia a partir da última data que o banco mandou;
// sem nenhum dos dois, devolve null (não dá pra calcular vencimento).
function diaFechamentoEfetivoOF(cartaoOF) {
  if (!cartaoOF) return null;
  if (cartaoOF.diaFechamentoManual) return Number(cartaoOF.diaFechamentoManual);
  if (cartaoOF.dataFechamento) return parseDataLocal(cartaoOF.dataFechamento).getDate();
  return null;
}
function diaVencimentoEfetivoOF(cartaoOF) {
  if (!cartaoOF) return null;
  if (cartaoOF.diaVencimentoManual) return Number(cartaoOF.diaVencimentoManual);
  if (cartaoOF.dataVencimento) return parseDataLocal(cartaoOF.dataVencimento).getDate();
  return null;
}

// A data que entra em Movimentações pra uma compra no cartão é a data de
// VENCIMENTO da fatura que ela cai (mesma regra do cadastro manual de
// cartões) — não a data em que a compra aconteceu. Assim, quando você paga
// a fatura, todas as compras daquele ciclo aparecem juntas na mesma data,
// e "a pagar" reflete o que você realmente vai desembolsar e quando.
// Devolve null se não der pra calcular (sem dia de vencimento conhecido,
// nem informado pelo banco nem cadastrado manualmente) — nesse caso quem
// chama usa a data real da transação como já fazia antes.
function calcularVencimentoCartaoOF(cartaoOF, dataTransacaoStr) {
  const diaVencimento = diaVencimentoEfetivoOF(cartaoOF);
  if (!diaVencimento) return null;
  const diaFechamento = diaFechamentoEfetivoOF(cartaoOF);
  let ano, mes; // mes 0-indexado, já apontando pro ciclo/fatura certo
  if (diaFechamento) {
    const ciclo = calcularCicloInicial(dataTransacaoStr, diaFechamento);
    ano = ciclo.ano; mes = ciclo.mes;
  } else {
    // Sem dia de fechamento conhecido: assume que a compra sempre cai na
    // fatura do mês seguinte (mais seguro que supor "deste mês").
    const d = parseDataLocal(dataTransacaoStr);
    ano = d.getFullYear(); mes = d.getMonth() + 1;
  }
  return calcularProximoVencimento(diaVencimento, new Date(ano, mes, 1));
}

function abrirModalConfigurarCicloOF(id) {
  const c = STATE.cartoesOpenFinance.find((x) => x.id === id);
  if (!c) return mostrarToast("Cartão não encontrado.", true);
  document.getElementById("config-ciclo-of-id").value = c.id;
  document.getElementById("config-ciclo-of-fechamento").value = diaFechamentoEfetivoOF(c) || "";
  document.getElementById("config-ciclo-of-vencimento").value = diaVencimentoEfetivoOF(c) || "";
  document.getElementById("modal-configurar-ciclo-of").classList.add("active");
}
function fecharModalConfigurarCicloOF() {
  document.getElementById("modal-configurar-ciclo-of").classList.remove("active");
}
document.getElementById("btn-cancelar-config-ciclo-of").addEventListener("click", fecharModalConfigurarCicloOF);
document.getElementById("modal-configurar-ciclo-of").addEventListener("click", (e) => {
  if (e.target.id === "modal-configurar-ciclo-of") fecharModalConfigurarCicloOF();
});

document.getElementById("btn-salvar-config-ciclo-of").addEventListener("click", async () => {
  const id = document.getElementById("config-ciclo-of-id").value;
  const diaFechamentoManual = Number(document.getElementById("config-ciclo-of-fechamento").value) || null;
  const diaVencimentoManual = Number(document.getElementById("config-ciclo-of-vencimento").value) || null;
  if (diaVencimentoManual && (diaVencimentoManual < 1 || diaVencimentoManual > 31)) {
    return mostrarToast("Dia de vencimento inválido.", true);
  }
  if (diaFechamentoManual && (diaFechamentoManual < 1 || diaFechamentoManual > 31)) {
    return mostrarToast("Dia de fechamento inválido.", true);
  }
  try {
    await updateDoc(doc(db, "cartoesOpenFinance", id), { diaFechamentoManual, diaVencimentoManual });
    const cartaoAtualizado = { ...STATE.cartoesOpenFinance.find((x) => x.id === id), diaFechamentoManual, diaVencimentoManual };
    fecharModalConfigurarCicloOF();
    const qtd = await recalcularDatasCartaoOF(cartaoAtualizado);
    mostrarToast(qtd ? `Ciclo salvo — ${qtd} movimentação(ões) tiveram a data de vencimento recalculada.` : "Ciclo salvo.");
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

// Recalcula, com base no dia de fechamento/vencimento (manual ou vindo do
// banco), a data de vencimento das movimentações de cartão JÁ importadas
// dessa instituição — sem isso, configurar o ciclo só corrigiria as
// próximas sincronizações, deixando o que já está lançado com a data
// antiga (errada). Só toca em transações reais (não em previsões futuras,
// que serão corrigidas naturalmente quando a compra real chegar).
async function recalcularDatasCartaoOF(cartaoOF) {
  const snap = await getDocs(query(
    collection(db, "movimentacoes"),
    where("contaTipo", "==", "cartao"),
    where("origem", "==", "Open Finance"),
    where("instituicao", "==", cartaoOF.instituicao)
  ));
  const batch = writeBatch(db);
  let mudancas = 0;
  snap.docs.forEach((d) => {
    const m = d.data();
    if (m.previsao === true) return;
    const dataBase = m.dataTransacaoReal || m.data;
    const novaData = calcularVencimentoCartaoOF(cartaoOF, dataBase);
    if (novaData && novaData !== m.data) {
      batch.update(doc(db, "movimentacoes", d.id), { data: novaData, dataTransacaoReal: dataBase });
      mudancas++;
    }
  });
  if (mudancas) await batch.commit();
  return mudancas;
}

// Mantém o "pago"/"pendente" de todas as transações de cartão de uma
// instituição em dia sozinho, sem precisar de conciliação manual: percorre
// TODAS as transações de cartão daquele banco em ordem cronológica e
// aplica a regra
// que qualquer cartão de crédito usa na prática — cada pagamento/estorno
// (crédito) quita as compras mais antigas em aberto primeiro (FIFO), até
// esgotar o valor do crédito. O que sobrar em aberto é a dívida atual real.
// Essa regra foi validada batendo, item por item, com uma conciliação
// manual real feita junto com o usuário antes de virar automática.
async function aplicarFifoCartao(instituicao) {
  const [movsSnap, lancSnap] = await Promise.all([
    getDocs(query(collection(db, "movimentacoes"), where("contaTipo", "==", "cartao"), where("origem", "==", "Open Finance"), where("instituicao", "==", instituicao))),
    getDocs(collection(db, "lancamentos"))
  ]);
  const mapaLanc = {};
  lancSnap.docs.forEach((d) => (mapaLanc[d.id] = d.data()));

  const todas = movsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((m) => m.previsao !== true)
    .map((m) => ({ ...m, tipoReal: (mapaLanc[m.lancamentoId] || {}).tipo }))
    // Mesma data: crédito processa antes do débito (não muda o resultado
    // na prática, só deixa o comportamento previsível).
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : (a.tipoReal === "Entrada" ? -1 : 1)));

  const filaDebitos = [];
  const paraPago = new Set();
  todas.forEach((m) => {
    if (m.tipoReal === "Entrada") {
      paraPago.add(m.id);
      let restante = arredondar2(Number(m.valor) || 0);
      while (restante > 0.005 && filaDebitos.length) {
        const proximo = filaDebitos[0];
        if (proximo.valor <= restante + 0.005) {
          paraPago.add(proximo.id);
          restante = arredondar2(restante - proximo.valor);
          filaDebitos.shift();
        } else {
          break; // cobre só parcialmente — não dá pra "meio pagar" uma transação
        }
      }
    } else {
      filaDebitos.push({ id: m.id, valor: Number(m.valor) || 0 });
    }
  });

  const batch = writeBatch(db);
  let mudancas = 0;
  todas.forEach((m) => {
    const deveFicarPago = paraPago.has(m.id);
    if (m.pago !== deveFicarPago) {
      batch.update(doc(db, "movimentacoes", m.id), { pago: deveFicarPago });
      mudancas++;
    }
  });
  if (mudancas) await batch.commit();
  return mudancas;
}

async function sincronizarConexao(conexaoId) {
  const conexao = STATE.conexoesBancarias.find((c) => c.id === conexaoId);
  if (!conexao) return mostrarToast("Conexão não encontrada.", true);
  try {
    mostrarToast(`Sincronizando ${conexao.instituicao || "banco"}...`);

    const respContas = await chamarProxyPluggy({ action: "listAccounts", itemId: conexao.itemId });
    const contas = respContas.accounts || [];
    if (!contas.length) {
      await updateDoc(doc(db, "conexoesBancarias", conexaoId), { ultimaSincronizacao: serverTimestamp(), status: "conectado" });
      mostrarToast("Nenhuma conta encontrada nesta conexão.");
      return;
    }

    // Cartões de crédito da conexão: atualiza limite/fatura ANTES das
    // transações, independente de ter transação nova ou não. Guarda o
    // cartão mesclado (dados do banco + config manual) por accountId, pra
    // calcular a data de vencimento de cada transação logo abaixo.
    const mapaCartaoOFPorConta = {};
    for (const conta of contas) {
      if (conta.type === "CREDIT") mapaCartaoOFPorConta[conta.id] = await sincronizarCartaoOpenFinance(conexaoId, conexao, conta);
    }

    const hoje = new Date();
    const de = new Date(hoje);
    de.setDate(de.getDate() - 90);
    const dataDe = formatarDataISO(de);
    const dataAte = formatarDataISO(hoje);

    // "cartao" vem do type "CREDIT" que a Pluggy devolve pra cartão de
    // crédito — é só uma etiqueta pra filtrar em Movimentações, não tem
    // nenhuma relação com o cadastro manual de cartões (fatura, parcelas
    // etc.) — são dois jeitos independentes de registrar gasto no cartão.
    let todasTransacoes = [];
    for (const conta of contas) {
      const contaTipo = conta.type === "CREDIT" ? "cartao" : "banco";
      const respTrans = await chamarProxyPluggy({ action: "listTransactions", accountId: conta.id, from: dataDe, to: dataAte });
      (respTrans.transactions || []).forEach((t) => { t._contaTipo = contaTipo; });
      todasTransacoes = todasTransacoes.concat(respTrans.transactions || []);
    }

    const jaImportadas = new Set(STATE.movimentacoes.map((m) => m.pluggyTransactionId).filter(Boolean));
    const novas = todasTransacoes.filter((t) => t.id && !jaImportadas.has(t.id));

    if (!novas.length) {
      await updateDoc(doc(db, "conexoesBancarias", conexaoId), { ultimaSincronizacao: serverTimestamp(), status: "conectado" });
      // Reaplica o FIFO mesmo sem transação nova — mantém a situação de
      // pagamento do cartão corrigida sozinha se algo tiver mudado (ex:
      // edição manual) desde a última sincronização.
      if (contas.some((c) => c.type === "CREDIT")) await aplicarFifoCartao(conexao.instituicao);
      mostrarToast("Tudo em dia — nenhuma transação nova.");
      return;
    }

    // Cria (ou reaproveita) os lançamentos genéricos ANTES do lote, pra já
    // ter o ID deles na hora de gravar as movimentações.
    const lancEntradaId = await garantirLancamentoImportado("Entrada");
    const lancSaidaId = await garantirLancamentoImportado("Saida");
    const pendentesConsumidos = new Set();
    // Marcadores "grupo#parcela" das previsões que já existem no banco de
    // dados — evita recriar a mesma parcela futura a cada sincronização.
    // Marca toda parcela (prevista OU já real) que já existe no banco de
    // dados pra essa compra — cobre tanto "não recriar a mesma previsão
    // de novo" quanto "não prever uma parcela que já chegou de verdade
    // numa sincronização anterior".
    const marcadoresParcelaExistentes = new Set();
    STATE.movimentacoes.forEach((m) => {
      if (m.grupoParcelamento && m.parcelaAtual != null) marcadoresParcelaExistentes.add(m.grupoParcelamento + "#" + m.parcelaAtual);
    });
    // Também marca as parcelas que já vêm como transação REAL nesta mesma
    // sincronização — sem isso, se duas parcelas da mesma compra chegarem
    // juntas (ex: depois de ficar muito tempo sem sincronizar), a mais
    // antiga geraria uma previsão pra parcela que a mais nova já está
    // trazendo de verdade, duplicando.
    novas.forEach((t) => {
      const m = t.creditCardMetadata;
      if (m && m.installmentNumber != null && m.totalInstallments) {
        const g = chaveGrupoParcelamento(t, m);
        if (g) marcadoresParcelaExistentes.add(g + "#" + m.installmentNumber);
      }
    });

    // Jev antes do lote (o forEach abaixo é síncrono): só pras novas que
    // nenhuma regra pega. Falhou, segue sem ele.
    const { resultados: jevPorTransacao, indisponivel: jevIndisponivel } = await classificarComJev(novas);

    let qtdAutoCategorizadas = 0;
    let qtdConciliadas = 0;
    let qtdPrevisoesGeradas = 0;
    let qtdJev = 0;
    let qtdSugestoesJev = 0;
    const batch = writeBatch(db);
    novas.forEach((t) => {
      const valor = Number(t.amount) || 0;
      const tipo = tipoTransacaoPluggy(t);
      const chave = chaveCategorizador(t);
      const regraAplicavel = chave ? encontrarRegraAplicavel(chave, valor) : null;
      const lancamentoIdRegra = regraAplicavel ? regraAplicavel.lancamentoId : null;

      const meta = t.creditCardMetadata;
      const ehParcelaDeCartao = !!(meta && meta.installmentNumber != null && meta.totalInstallments);
      const grupoParcelamento = ehParcelaDeCartao ? chaveGrupoParcelamento(t, meta) : null;
      const dadosParcela = ehParcelaDeCartao ? {
        parcelaAtual: meta.installmentNumber, parcelaTotal: meta.totalInstallments,
        valorTotalCompra: meta.totalAmount != null ? Number(meta.totalAmount) : null
      } : { parcelaAtual: null, parcelaTotal: null, valorTotalCompra: null };

      // A Pluggy manda "date" como um instante de verdade (ex.:
      // "2026-08-30T00:08:00.000Z" = 29/08 21h08 no horário do Brasil) —
      // pegar só os 10 primeiros caracteres da string pegava a data em
      // UTC, não a local, então uma compra feita à noite virava "dia
      // seguinte" no sistema (bug real, achado comparando com o extrato
      // do banco). new Date(t.date) + formatarDataISO()/getHours()
      // convertem pro fuso local de verdade (o do navegador — para uso
      // pessoal no Brasil, é o fuso certo). Sem "date" (não deveria
      // acontecer, mas por segurança), cai pro fim do período pedido.
      const instanteTransacao = t.date ? new Date(t.date) : parseDataLocal(dataAte);
      const dataTransacao = formatarDataISO(instanteTransacao);
      const horaTransacao = t.date
        ? `${String(instanteTransacao.getHours()).padStart(2, "0")}:${String(instanteTransacao.getMinutes()).padStart(2, "0")}`
        : "";
      // Pra cartão, o que entra em Movimentações é a data de VENCIMENTO da
      // fatura (mesma regra do cadastro manual de cartões) — não a data em
      // que a compra aconteceu. Assim, pagar a fatura = tudo daquele ciclo
      // aparece junto na mesma data. Guarda a data (e hora) real da
      // transação à parte, só pra referência (mostrada como sublabel).
      const cartaoOF = t._contaTipo === "cartao" ? mapaCartaoOFPorConta[t.accountId] : null;
      const vencimentoCalculado = cartaoOF ? calcularVencimentoCartaoOF(cartaoOF, dataTransacao) : null;
      const dataParaMovimentacao = vencimentoCalculado || dataTransacao;

      // Conciliação tem duas formas, da mais precisa pra mais genérica:
      // 1) Essa parcela já tinha sido PREVISTA numa sincronização anterior
      //    (mesmo grupo de compra + mesmo número de parcela) — casa exato.
      // 2) Sem previsão, mas já existe uma regra pra esse estabelecimento —
      //    procura um lançamento pendente (manual ou recorrente) do mesmo
      //    lançamento, com data próxima (até 7 dias), e ATUALIZA ele em vez
      //    de criar outro. Não exige valor igual de propósito — contas como
      //    energia variam de mês a mês; o valor real do banco substitui o
      //    estimado.
      const previsaoCorrespondente = grupoParcelamento
        ? encontrarPrevisaoParaConciliar(grupoParcelamento, meta.installmentNumber, pendentesConsumidos)
        : null;
      const pendente = previsaoCorrespondente || (lancamentoIdRegra
        ? encontrarPendenteParaConciliar(lancamentoIdRegra, dataParaMovimentacao, pendentesConsumidos)
        : null);
      if (lancamentoIdRegra) qtdAutoCategorizadas++;

      // Se veio de uma previsão, mantém o lançamento que ela já tinha
      // (herdado da parcela anterior da mesma compra) — senão usa a regra
      // ou cai no genérico de sempre.
      // Jev só vale quando nem previsão nem regra resolveram. Escolha
      // aplicada (acima do limiar) entra como revisada; abaixo, fica a
      // revisar e guarda a sugestão pro modal. Nunca concilia com pendente
      // nem cria regra: um palpite errado não pode sobrescrever o que você
      // lançou à mão, e regra só nasce da sua correção.
      const jev = (!previsaoCorrespondente && !lancamentoIdRegra) ? jevPorTransacao.get(t.id) : null;
      const jevAplicado = jev && jev.aplicar ? jev.sugestao : null;
      const jevSugestao = jev && !jev.aplicar ? jev.sugestao : null;
      if (jevAplicado) qtdJev++;
      if (jevSugestao) qtdSugestoesJev++;

      const lancamentoId = (previsaoCorrespondente && previsaoCorrespondente.lancamentoId)
        || lancamentoIdRegra || (jevAplicado && jevAplicado.lancamentoId) || (tipo === "Saida" ? lancSaidaId : lancEntradaId);

      // "Revisado" só quando já sabemos com confiança do que se trata: veio
      // de uma previsão (herda a categorização já feita na parcela
      // anterior), casou por regra aprendida, ou conciliou com algo que
      // você mesmo já tinha categorizado na mão. Caindo no genérico (sem
      // nenhum desses três), continua "A REVISAR" como sempre foi.
      const jaCategorizadaComConfianca = !!(previsaoCorrespondente || lancamentoIdRegra || pendente || jevAplicado);

      // "Pago" significa coisas diferentes pra conta bancária e pra cartão:
      // numa conta, a transação já ter acontecido no extrato JÁ é o
      // dinheiro tendo saído — pago de verdade. No cartão, uma COMPRA
      // (Saída — reduz o limite disponível) só entra na fatura, fica em
      // aberto até você realmente pagar. Já um PAGAMENTO/estorno no cartão
      // (Entrada — devolve limite) é uma ação que já aconteceu por
      // completo — nasce PAGO, não tem "fatura" pra esperar.
      const jaPago = t._contaTipo !== "cartao" || tipo === "Entrada";

      const dadosOpenFinance = {
        origem: "Open Finance", pluggyTransactionId: t.id, conexaoId: conexaoId, instituicao: conexao.instituicao || "Banco",
        contaTipo: t._contaTipo || "banco", revisado: jaCategorizadaComConfianca, previsao: false,
        descricaoOrigem: t.description || t.descriptionRaw || "", dataTransacaoReal: dataTransacao,
        horaTransacaoReal: horaTransacao,
        chaveCategorizador: chave, grupoParcelamento, ...dadosParcela,
        ...(jevAplicado ? { categorizadoPor: "jev", jevProbabilidade: jevAplicado.probabilidade } : {}),
        ...(jevSugestao ? { sugestaoJev: jevSugestao } : {})
      };

      if (pendente) {
        pendentesConsumidos.add(pendente.id);
        qtdConciliadas++;
        batch.update(doc(db, "movimentacoes", pendente.id), {
          lancamentoId, pago: jaPago, data: dataParaMovimentacao, valor: Math.abs(arredondar2(valor)), ...dadosOpenFinance
        });
      } else {
        const movRef = doc(collection(db, "movimentacoes"));
        batch.set(movRef, {
          lancamentoId, data: dataParaMovimentacao, valor: Math.abs(arredondar2(valor)), pago: jaPago,
          responsavel: "", cartaoId: null, compraParceladaId: null, ...dadosOpenFinance, createdAt: serverTimestamp()
        });
      }

      // Compra parcelada com parcelas ainda por vir: gera as previstas que
      // ainda não existem, pra aparecerem como PENDENTE em Movimentações
      // já agora, em vez de só quando cada uma acontecer de verdade. Usa a
      // data de vencimento (não a da compra) como base pra somar os meses,
      // senão as parcelas futuras cairiam no dia da compra, não no dia
      // certo da fatura.
      if (ehParcelaDeCartao && meta.totalInstallments > meta.installmentNumber) {
        qtdPrevisoesGeradas += meta.totalInstallments - meta.installmentNumber;
        const marcaJev = jevAplicado ? { categorizadoPor: "jev", jevProbabilidade: jevAplicado.probabilidade } : null;
        gerarPrevisoesFuturas(batch, t, meta, grupoParcelamento, lancamentoId, conexaoId, conexao, t._contaTipo || "cartao", marcadoresParcelaExistentes, dataParaMovimentacao, marcaJev);
      }
    });
    batch.update(doc(db, "conexoesBancarias", conexaoId), { ultimaSincronizacao: serverTimestamp(), status: "conectado" });
    await batch.commit();

    // Reaplica o FIFO do cartão depois de gravar tudo — cobre tanto
    // pagamentos novos quitando compras antigas quanto ajustes que a
    // sincronização acabou de fazer.
    const temCartao = contas.some((c) => c.type === "CREDIT");
    const qtdFifoAjustadas = temCartao ? await aplicarFifoCartao(conexao.instituicao) : 0;

    const partesResumo = [];
    if (qtdConciliadas) partesResumo.push(`${qtdConciliadas} conciliada(s) com lançamento(s) pendente(s)`);
    if (qtdAutoCategorizadas - qtdConciliadas > 0) partesResumo.push(`${qtdAutoCategorizadas - qtdConciliadas} categorizada(s) automaticamente por regra`);
    if (qtdJev) partesResumo.push(`${qtdJev} categorizada(s) pelo Jev`);
    if (qtdSugestoesJev) partesResumo.push(`${qtdSugestoesJev} com sugestão do Jev pra conferir`);
    if (jevIndisponivel) partesResumo.push("Jev indisponível, ficou sem ele");
    if (qtdPrevisoesGeradas) partesResumo.push(`${qtdPrevisoesGeradas} parcela(s) futura(s) prevista(s)`);
    if (qtdFifoAjustadas) partesResumo.push(`${qtdFifoAjustadas} situação(ões) de pagamento do cartão ajustada(s) automaticamente`);
    const sufixo = partesResumo.length ? ` (${partesResumo.join(", ")})` : "";
    mostrarToast(`${novas.length} transação(ões) importada(s) de ${conexao.instituicao || "banco"}${sufixo}. Recategorize em Movimentações se quiser.`);
  } catch (err) {
    mostrarToast("Não foi possível sincronizar: " + err.message, true);
    try { await updateDoc(doc(db, "conexoesBancarias", conexaoId), { status: "erro" }); } catch (err2) { /* ignora falha secundária */ }
  }
}

const btnConectarBanco = document.getElementById("btn-conectar-banco");
if (btnConectarBanco) {
  btnConectarBanco.addEventListener("click", async () => {
    try {
      const resp = await chamarProxyPluggy({ action: "connectToken" });
      if (!resp.connectToken) throw new Error("Token de conexão não recebido.");
      if (typeof window.PluggyConnect === "undefined") {
        throw new Error("Widget da Pluggy Connect não carregou — confira o <script> no index.html.");
      }
      const pluggyConnect = new window.PluggyConnect({
        connectToken: resp.connectToken,
        // Sandbox da Pluggy (plano gratuito) só conecta a bancos de teste —
        // troque pra false só depois de migrar pra uma conta de produção
        // (veja o README, seção "Conexões Bancárias").
        includeSandbox: true,
        onSuccess: async (itemData) => {
          try {
            const item = (itemData && itemData.item) || {};
            const instituicao = (item.connector && item.connector.name) || "Banco conectado";
            const ref = await addDoc(collection(db, "conexoesBancarias"), {
              itemId: item.id, instituicao, status: "conectado", ultimaSincronizacao: null,
              ativoParaPessoal: true, createdAt: serverTimestamp()
            });
            mostrarToast("Banco conectado! Importando as transações...");
            await sincronizarConexao(ref.id);
          } catch (err) {
            mostrarToast("Banco conectado, mas não foi possível salvar a conexão: " + err.message, true);
          }
        },
        onError: () => mostrarToast("Não foi possível conectar o banco. Tente novamente.", true)
      });
      pluggyConnect.init();
    } catch (err) {
      mostrarToast("Não foi possível iniciar a conexão bancária: " + err.message, true);
    }
  });
}

/* ══════════════ CUSTOS RECORRENTES ══════════════ */

function renderRecKpis() {
  const ativos = STATE.recorrentes.filter((r) => r.ativo === true);
  const inativos = STATE.recorrentes.filter((r) => r.ativo !== true);
  const totalMensalAtivos = ativos.reduce((s, r) => s + (Number(r.valor) || 0), 0);
  document.getElementById("rec-kpi-grid").innerHTML =
    kpiCard("Recorrentes ativos", String(ativos.length), true) +
    kpiCard("Recorrentes inativos", String(inativos.length), inativos.length === 0) +
    kpiCard("Total mensal (ativos)", moeda(totalMensalAtivos), true);
}

function renderRecorrentes() {
  const mapaLanc = mapaLancamentos();
  const body = document.getElementById("recs-body");
  if (!STATE.recorrentes.length) {
    body.innerHTML = '<tr><td colspan="5" class="empty">Nenhum custo recorrente cadastrado ainda.</td></tr>';
  } else {
    body.innerHTML = STATE.recorrentes.map((r) => {
      const nomeLanc = (mapaLanc[r.lancamentoId] || {}).nome || "(excluído)";
      const prox = calcularProximoVencimento(r.diaVencimento);
      return (
        `<tr class="linha-clicavel" data-abrir-recorrente="${r.id}"><td>${esc(nomeLanc)}</td><td class="num">${moeda(r.valor)}</td><td>${r.diaVencimento}</td>` +
        `<td>${dataBR(prox)}</td><td><span class="stamp ${r.ativo ? "ativo" : "inativo"}" data-alternar-ativo="${r.id}" data-novo-ativo="${!r.ativo}">${r.ativo ? "ATIVO" : "INATIVO"}</span></td></tr>`
      );
    }).join("");
    document.querySelectorAll("[data-abrir-recorrente]").forEach((tr) => {
      tr.addEventListener("click", () => abrirModalEditarRecorrente(tr.dataset.abrirRecorrente));
    });
    document.querySelectorAll("[data-alternar-ativo]").forEach((stamp) => {
      stamp.addEventListener("click", (e) => {
        e.stopPropagation();
        alternarAtivoRecorrente(stamp.dataset.alternarAtivo, stamp.dataset.novoAtivo === "true");
      });
    });
  }
  renderRecKpis();
}

function abrirModalEditarRecorrente(id) {
  const r = STATE.recorrentes.find((x) => x.id === id);
  if (!r) return mostrarToast("Custo recorrente não encontrado.", true);
  preencherSelectsLancamento();
  document.getElementById("edit-rec-id").value = r.id;
  definirComboLancamento("edit-rec-lancamento", r.lancamentoId);
  document.getElementById("edit-rec-valor").value = r.valor;
  document.getElementById("edit-rec-inicio").value = r.dataInicio;
  document.getElementById("edit-rec-dia").value = r.diaVencimento;
  document.getElementById("edit-rec-ativo").value = r.ativo ? "true" : "false";
  document.getElementById("modal-editar-recorrente").classList.add("active");
}
function fecharModalEditarRecorrente() {
  document.getElementById("modal-editar-recorrente").classList.remove("active");
}
document.getElementById("btn-cancelar-edicao-rec").addEventListener("click", fecharModalEditarRecorrente);
document.getElementById("modal-editar-recorrente").addEventListener("click", (e) => {
  if (e.target.id === "modal-editar-recorrente") fecharModalEditarRecorrente();
});

document.getElementById("btn-salvar-edicao-rec").addEventListener("click", async () => {
  const id = document.getElementById("edit-rec-id").value;
  const lancamentoId = document.getElementById("edit-rec-lancamento").value;
  const valor = Number(document.getElementById("edit-rec-valor").value);
  const dataInicio = document.getElementById("edit-rec-inicio").value;
  const diaVencimento = Number(document.getElementById("edit-rec-dia").value);
  const ativo = document.getElementById("edit-rec-ativo").value === "true";
  if (!lancamentoId) return mostrarToast("Selecione um lançamento.", true);
  if (!valor || !dataInicio || !diaVencimento) return mostrarToast("Preencha valor, data de início e dia de vencimento.", true);
  try {
    await updateDoc(doc(db, "recorrentes", id), { lancamentoId, valor, dataInicio, diaVencimento, ativo });
    mostrarToast("Custo recorrente atualizado!");
    fecharModalEditarRecorrente();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

document.getElementById("btn-excluir-recorrente").addEventListener("click", async () => {
  const id = document.getElementById("edit-rec-id").value;
  if (!(await confirmar("Excluir este custo recorrente? Movimentações já lançadas por ele não são afetadas."))) return;
  try {
    await deleteDoc(doc(db, "recorrentes", id));
    mostrarToast("Custo recorrente excluído.");
    fecharModalEditarRecorrente();
  } catch (err) {
    mostrarToast("Não foi possível excluir: " + err.message, true);
  }
});

function renderHistorico() {
  const body = document.getElementById("historico-body");
  if (!STATE.historico.length) {
    body.innerHTML = '<tr><td colspan="6" class="empty">Nenhuma alteração registrada ainda.</td></tr>';
    return;
  }
  const ordenado = [...STATE.historico].sort((a, b) => tsParaMillis(b.dataHora) - tsParaMillis(a.dataHora));
  body.innerHTML = ordenado.map((h) => (
    `<tr><td>${fmtDataHora(h.dataHora)}</td><td>${esc(h.nomeLancamento || "")}</td>` +
    `<td><span class="campo-alterado">${esc(h.campo)}</span></td>` +
    `<td>${esc(h.valorAnterior)}</td><td>${esc(h.valorNovo)}</td><td>${esc(h.tipoAlteracao)}</td></tr>`
  )).join("");
}

function kpiCard(label, value, positivo) {
  return (
    `<div class="kpi-card ${positivo ? "positive" : "negative"}">` +
    `<div class="label">${label}</div>` +
    `<div class="value num">${value}</div></div>`
  );
}

/* ══════════════ DASHBOARD: PERÍODO, GRÁFICOS ══════════════ */

// Paleta categórica validada (skill dataviz) — ordem fixa, nunca sorteada;
// a 9ª categoria em diante dobra em "Outras" em vez de repetir cor.
const CORES_CATEGORICAS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"];
const COR_OUTRAS = "#9AA7BD";

// Categorias que o Felipe usa pra Pix bancário ligado a fatura de cartão
// (pagar a fatura, débito de dívida de cartão parado no rotativo...) — são
// movimentações de CONTA (contaTipo "banco", dinheiro saiu de verdade),
// não de cartão, mas ainda assim são "assunto de cartão" pro Felipe, então
// ficam de fora das mesmas telas/relatórios que o cartão em si.
const CATEGORIAS_FATURA_CARTAO = ["Saldo de Fatura", "Débito Fatura"];

// "m" já precisa estar enriquecida (com .categoria do lançamento).
function ehMovimentacaoDeCartao(m) {
  return m.contaTipo === "cartao" || !!m.cartaoId || CATEGORIAS_FATURA_CARTAO.includes(m.categoria);
}

// Movimentações "normais" (sem cartão, sem transferência) dentro de um
// intervalo de datas — base compartilhada pelos KPIs de período e pelo
// gráfico de categorias.
function movimentacoesNoPeriodo(de, ate) {
  const mapaLanc = mapaLancamentos();
  const conexoesAtivas = conexoesAtivasParaPessoal();
  return STATE.movimentacoes
    .filter((m) => movimentacaoVisivel(m, conexoesAtivas))
    .map((m) => {
      const l = mapaLanc[m.lancamentoId] || {};
      const nomeLancamento = l.nome || "(excluído)";
      const usaDescricaoComoTitulo = m.origem === "Open Finance" && !!m.descricaoOrigem && nomeLancamento === "Importado do banco";
      return {
        ...m, tipo: l.tipo || "", categoria: l.categoria || "", nomeLancamento,
        tituloLista: usaDescricaoComoTitulo ? m.descricaoOrigem : nomeLancamento
      };
    })
    .filter((m) => !ehMovimentacaoDeCartao(m))
    .filter((m) => m.tipo !== "Transferencia")
    .filter((m) => (!de || m.data >= de) && (!ate || m.data <= ate))
    .sort(ordenarPorDataHoraComManualNoTopo);
}

// Mesmo critério de ordenação usado em Movimentações e no Dashboard: sem
// hora real (Manual/Recorrente) sempre primeiro; entre os do banco, por
// data+hora de verdade, da mais recente pra mais antiga.
function ordenarPorDataHoraComManualNoTopo(a, b) {
  const semHoraA = a.origem === "Manual" || a.origem === "Recorrente";
  const semHoraB = b.origem === "Manual" || b.origem === "Recorrente";
  if (semHoraA !== semHoraB) return semHoraA ? -1 : 1;
  if (semHoraA) {
    return a.data !== b.data ? (a.data < b.data ? 1 : -1) : tsParaMillis(b.createdAt) - tsParaMillis(a.createdAt);
  }
  const dataHoraA = `${a.data} ${a.horaTransacaoReal || "00:00"}`;
  const dataHoraB = `${b.data} ${b.horaTransacaoReal || "00:00"}`;
  return dataHoraA !== dataHoraB ? (dataHoraA < dataHoraB ? 1 : -1) : tsParaMillis(b.createdAt) - tsParaMillis(a.createdAt);
}

// Filtros de Tipo e Banco (dropdowns) recalculam de verdade os gráficos e
// KPIs — Categoria (dropdown OU clique numa fatia) só filtra a LISTA de
// transações embaixo, sem remodelar a rosca (que já É a quebra por
// categoria; "filtrar" ali só deixaria uma fatia só, sem graça).
function movimentacoesFiltradasDash() {
  const base = movimentacoesNoPeriodo(STATE.filtroDashDe, STATE.filtroDashAte);
  return base
    .filter((m) => !STATE.filtroDashTipo || m.tipo === STATE.filtroDashTipo)
    .filter((m) => !STATE.filtroDashBanco || (m.instituicao || "") === STATE.filtroDashBanco);
}

function transacoesListaDash(listaFiltrada) {
  if (!STATE.filtroDashCategoria) return listaFiltrada;
  if (STATE.filtroDashCategoria === "Outras" && STATE.filtroDashCategoriasOutras) {
    return listaFiltrada.filter((m) => STATE.filtroDashCategoriasOutras.includes(m.categoria));
  }
  return listaFiltrada.filter((m) => m.categoria === STATE.filtroDashCategoria);
}

// Opções dos dropdowns vêm sempre do período inteiro (sem aplicar tipo,
// banco ou categoria) — assim a lista de opções não encolhe conforme você
// vai filtrando.
function preencherFiltrosDash(listaPeriodo) {
  const bancos = new Set();
  const categorias = new Set();
  listaPeriodo.forEach((m) => {
    if (m.instituicao) bancos.add(m.instituicao);
    if (m.categoria) categorias.add(m.categoria);
  });
  // O valor selecionado vem sempre de STATE (fonte da verdade), nunca do
  // que já estava no <select> — senão uma seleção limpa por clique na
  // rosca (que mexe em STATE, não no DOM do dropdown) ficaria com o
  // dropdown "preso" mostrando a categoria antiga.
  const selBanco = document.getElementById("dash-filtro-banco");
  selBanco.innerHTML = '<option value="">Todos os bancos</option>' +
    [...bancos].sort((a, b) => a.localeCompare(b, "pt-BR")).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
  selBanco.value = STATE.filtroDashBanco;

  const selCategoria = document.getElementById("dash-filtro-categoria");
  selCategoria.innerHTML = '<option value="">Todas as categorias</option>' +
    [...categorias].sort((a, b) => a.localeCompare(b, "pt-BR")).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("");
  // "Outras" não é uma opção real do dropdown (é um agrupado só do
  // gráfico) — nesse caso o dropdown fica em branco, mesmo com a rosca
  // destacando a fatia.
  selCategoria.value = STATE.filtroDashCategoriasOutras ? "" : STATE.filtroDashCategoria;
}

function renderDashPeriodoKpis(lista) {
  let entrada = 0, saida = 0;
  lista.forEach((m) => {
    if (m.pago !== true) return;
    const valor = Number(m.valor) || 0;
    if (m.tipo === "Entrada") entrada += valor;
    else if (m.tipo === "Saida") saida += valor;
  });
  document.getElementById("dash-periodo-kpi-grid").innerHTML =
    kpiCard("Entrada no período", moeda(entrada), true) +
    kpiCard("Saída no período", moeda(saida), true);
}

// "tipo" é "Saida" (gastos) ou "Entrada" (entradas) — cartão e
// transferência já saem de "lista" lá na origem (movimentacoesNoPeriodo).
function agruparPorCategoria(lista, tipo) {
  const mapa = {};
  lista.forEach((m) => {
    if (m.pago !== true || m.tipo !== tipo) return;
    const cat = m.categoria || "Sem categoria";
    mapa[cat] = (mapa[cat] || 0) + (Number(m.valor) || 0);
  });
  return Object.entries(mapa)
    .map(([categoria, valor]) => ({ categoria, valor }))
    .sort((a, b) => b.valor - a.valor);
}

// Tooltip único, reaproveitado por todos os gráficos — cria a div uma vez
// e só reposiciona/reescreve o conteúdo a cada hover.
function mostrarTooltipViz(evt, texto) {
  let tt = document.getElementById("viz-tooltip");
  if (!tt) {
    tt = document.createElement("div");
    tt.id = "viz-tooltip";
    tt.className = "viz-tooltip";
    document.body.appendChild(tt);
  }
  tt.textContent = texto;
  tt.style.left = evt.clientX + 14 + "px";
  tt.style.top = evt.clientY + 14 + "px";
  tt.classList.add("active");
}
function esconderTooltipViz() {
  const tt = document.getElementById("viz-tooltip");
  if (tt) tt.classList.remove("active");
}

function arcoDonut(cx, cy, rOuter, rInner, a1, a2) {
  const large = (a2 - a1) > Math.PI ? 1 : 0;
  const x1 = cx + rOuter * Math.cos(a1), y1 = cy + rOuter * Math.sin(a1);
  const x2 = cx + rOuter * Math.cos(a2), y2 = cy + rOuter * Math.sin(a2);
  const x3 = cx + rInner * Math.cos(a2), y3 = cy + rInner * Math.sin(a2);
  const x4 = cx + rInner * Math.cos(a1), y4 = cy + rInner * Math.sin(a1);
  return `M ${x1} ${y1} A ${rOuter} ${rOuter} 0 ${large} 1 ${x2} ${y2} L ${x3} ${y3} A ${rInner} ${rInner} 0 ${large} 0 ${x4} ${y4} Z`;
}

// Clicar numa fatia (ou na legenda) seleciona aquela categoria — estilo BI:
// a fatia clicada fica em destaque total, as outras ficam opacas, e a
// lista de transações embaixo filtra só pra ela. Clicar de novo (ou em
// "Limpar seleção") desfaz. "Outras" é um agrupado de várias categorias
// pequenas — clicar nela filtra a lista por todas elas juntas.
function alternarSelecaoCategoriaDash(categoria, categoriasReais) {
  if (STATE.filtroDashCategoria === categoria) {
    STATE.filtroDashCategoria = "";
    STATE.filtroDashCategoriasOutras = null;
  } else {
    STATE.filtroDashCategoria = categoria;
    STATE.filtroDashCategoriasOutras = categoriasReais || null;
  }
  // O <select> de categoria é resincronizado a partir de STATE dentro de
  // preencherFiltrosDash(), chamado logo no início de renderDashboard().
  STATE.paginaDashTransacoes = 1;
  renderDashboard();
}

function renderGraficoCategorias(elId, grupos, rotuloTotal, mensagemVazia) {
  const el = document.getElementById(elId);
  const LIMITE = 8;
  const principais = grupos.slice(0, LIMITE);
  const resto = grupos.slice(LIMITE);
  const categoriasOutras = resto.map((g) => g.categoria);
  const grupoFinal = resto.length
    ? [...principais, { categoria: "Outras", valor: resto.reduce((s, g) => s + g.valor, 0) }]
    : principais;
  const total = grupoFinal.reduce((s, g) => s + g.valor, 0);

  if (!grupoFinal.length || total <= 0) {
    el.innerHTML = `<div class="empty">${esc(mensagemVazia)}</div>`;
    return;
  }

  const selecaoAtiva = !!STATE.filtroDashCategoria;
  const cx = 110, cy = 110, rOuter = 95, rInner = 58;
  const gap = grupoFinal.length > 1 ? 0.02 : 0;
  let anguloIni = -Math.PI / 2;
  let pathsHtml = "";
  let legendaHtml = "";
  grupoFinal.forEach((g, i) => {
    const fracao = g.valor / total;
    const anguloFim = anguloIni + fracao * Math.PI * 2;
    const cor = g.categoria === "Outras" ? COR_OUTRAS : CORES_CATEGORICAS[i % CORES_CATEGORICAS.length];
    const a1 = anguloIni + gap / 2, a2 = anguloFim - gap / 2;
    const selecionada = STATE.filtroDashCategoria === g.categoria;
    const classeEstado = selecionada ? " selecionada" : (selecaoAtiva ? " dimmed" : "");
    if (a2 > a1) {
      pathsHtml += `<path d="${arcoDonut(cx, cy, rOuter, rInner, a1, a2)}" fill="${cor}" class="fatia-donut${classeEstado}" data-categoria="${esc(g.categoria)}" data-tip="${esc(g.categoria)}: ${esc(moeda(g.valor))} (${(fracao * 100).toFixed(1)}%)"></path>`;
    }
    legendaHtml += (
      `<div class="legenda-item${classeEstado}" data-categoria="${esc(g.categoria)}">` +
      `<span class="legenda-swatch" style="background:${cor}"></span>` +
      `<span class="legenda-nome">${esc(g.categoria)}</span>` +
      `<span class="legenda-valor">${moeda(g.valor)} <small>(${(fracao * 100).toFixed(1)}%)</small></span></div>`
    );
    anguloIni = anguloFim;
  });

  el.innerHTML =
    `<div class="donut-wrap">` +
    `<svg viewBox="0 0 220 220" class="donut-svg">${pathsHtml}` +
    `<text x="110" y="103" text-anchor="middle" class="donut-total-label">${esc(rotuloTotal)}</text>` +
    `<text x="110" y="127" text-anchor="middle" class="donut-total-valor">${esc(moeda(total))}</text>` +
    `</svg>` +
    `<div class="donut-legenda">${legendaHtml}</div>` +
    `</div>`;

  const aoClicar = (categoria) => alternarSelecaoCategoriaDash(categoria, categoria === "Outras" ? categoriasOutras : null);
  el.querySelectorAll(".fatia-donut").forEach((path) => {
    path.addEventListener("mousemove", (e) => mostrarTooltipViz(e, path.dataset.tip));
    path.addEventListener("mouseleave", esconderTooltipViz);
    path.addEventListener("click", () => aoClicar(path.dataset.categoria));
  });
  el.querySelectorAll(".legenda-item").forEach((item) => {
    item.addEventListener("click", () => aoClicar(item.dataset.categoria));
  });
}

const PAGINA_DASH_TAMANHO = 10;

function renderTransacoesDash(lista) {
  const totalPaginas = Math.max(1, Math.ceil(lista.length / PAGINA_DASH_TAMANHO));
  STATE.paginaDashTransacoes = Math.min(Math.max(1, STATE.paginaDashTransacoes), totalPaginas);
  const inicio = (STATE.paginaDashTransacoes - 1) * PAGINA_DASH_TAMANHO;
  const pagina = lista.slice(inicio, inicio + PAGINA_DASH_TAMANHO);

  const body = document.getElementById("dash-transacoes-body");
  body.innerHTML = pagina.length
    ? pagina.map((m) => (
        `<tr class="linha-clicavel" data-abrir-mov-dash="${m.id}"><td>${dataBR(m.data)}${m.horaTransacaoReal ? `<span class="sublabel">${esc(m.horaTransacaoReal)}</span>` : ""}</td>` +
        `<td>${esc(m.tituloLista)}${m.origem === "Open Finance" && m.revisado !== true ? ' <span class="stamp revisar">A REVISAR</span>' : ""}${m.descricaoOrigem && m.descricaoOrigem !== m.tituloLista ? `<span class="sublabel">${esc(m.descricaoOrigem)}</span>` : ""}${m.categorizadoPor === "jev" ? '<span class="sublabel">pelo Jev</span>' : ""}</td>` +
        `<td>${esc(m.instituicao || "—")}</td>` +
        `<td><span class="badge-tipo ${m.tipo}">${rotuloTipo(m.tipo)}</span></td>` +
        `<td>${esc(m.categoria)}</td><td class="num">${moeda(m.valor)}</td>` +
        `<td><span class="stamp ${m.pago ? "pago" : "pendente"}" data-alternar-pagamento-dash="${m.id}" data-novo-pago="${!m.pago}">${m.pago ? "PAGO" : "PENDENTE"}</span></td></tr>`
      )).join("")
    : '<tr><td colspan="7" class="empty">Nenhuma transação com esse filtro.</td></tr>';
  // Mesmo comportamento da tabela de Movimentações: clicar na linha abre o
  // modal da movimentação (ver/editar/excluir); clicar no selo alterna pago.
  body.querySelectorAll("[data-abrir-mov-dash]").forEach((tr) => {
    tr.addEventListener("click", () => abrirModalMovimentacao(tr.dataset.abrirMovDash));
  });
  body.querySelectorAll("[data-alternar-pagamento-dash]").forEach((stamp) => {
    stamp.addEventListener("click", (e) => {
      e.stopPropagation();
      alternarPagamento(stamp.dataset.alternarPagamentoDash, stamp.dataset.novoPago === "true");
    });
  });

  const paginacao = document.getElementById("dash-transacoes-paginacao");
  paginacao.innerHTML = lista.length ? (
    `<button class="btn btn-small" id="btn-dash-pag-anterior" ${STATE.paginaDashTransacoes <= 1 ? "disabled" : ""}>‹ Anterior</button>` +
    `<span>Página ${STATE.paginaDashTransacoes} de ${totalPaginas} — ${lista.length} transação(ões)</span>` +
    `<button class="btn btn-small" id="btn-dash-pag-proxima" ${STATE.paginaDashTransacoes >= totalPaginas ? "disabled" : ""}>Próxima ›</button>`
  ) : "";
  const btnAnterior = document.getElementById("btn-dash-pag-anterior");
  if (btnAnterior) btnAnterior.addEventListener("click", () => { STATE.paginaDashTransacoes--; renderDashboard(); });
  const btnProxima = document.getElementById("btn-dash-pag-proxima");
  if (btnProxima) btnProxima.addEventListener("click", () => { STATE.paginaDashTransacoes++; renderDashboard(); });

  document.getElementById("btn-dash-limpar-selecao").style.display = STATE.filtroDashCategoria ? "" : "none";
}

// Um ponto por dia, últimos 30 dias — só movimentação de conta "normal"
// (sem cartão) já paga, tipo Saída, é o que conta como "compra" aqui.
function computarComprasUltimos30Dias() {
  const hoje = new Date();
  const dias = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(hoje);
    d.setDate(d.getDate() - i);
    dias.push(formatarDataISO(d));
  }
  const porDia = {};
  dias.forEach((d) => (porDia[d] = { qtd: 0, valor: 0 }));

  const mapaLanc = mapaLancamentos();
  const conexoesAtivas = conexoesAtivasParaPessoal();
  STATE.movimentacoes.forEach((m) => {
    if (!movimentacaoVisivel(m, conexoesAtivas)) return;
    if (m.pago !== true) return;
    if (!porDia[m.data]) return;
    const l = mapaLanc[m.lancamentoId] || {};
    if (l.tipo !== "Saida") return;
    if (ehMovimentacaoDeCartao({ ...m, categoria: l.categoria })) return;
    porDia[m.data].qtd += 1;
    porDia[m.data].valor += Number(m.valor) || 0;
  });
  return dias.map((d) => ({ data: d, ...porDia[d] }));
}

function svgGraficoLinha(pontos, campo, cor, formatador, titulo) {
  const w = 640, h = 170, padL = 8, padR = 8, padT = 20, padB = 24;
  const maxVal = Math.max(1, ...pontos.map((p) => p[campo]));
  const passoX = pontos.length > 1 ? (w - padL - padR) / (pontos.length - 1) : 0;
  const escalaY = (v) => padT + (h - padT - padB) * (1 - v / maxVal);
  const pathD = pontos.map((p, i) => `${i === 0 ? "M" : "L"} ${(padL + i * passoX).toFixed(1)} ${escalaY(p[campo]).toFixed(1)}`).join(" ");
  const xUltimo = padL + (pontos.length - 1) * passoX;
  const areaD = `${pathD} L ${xUltimo.toFixed(1)} ${h - padB} L ${padL} ${h - padB} Z`;
  const ultimo = pontos[pontos.length - 1];
  const pontosHtml = pontos.map((p, i) => {
    const x = padL + i * passoX, y = escalaY(p[campo]);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="transparent" class="ponto-linha" data-tip="${dataBR(p.data)}: ${esc(formatador(p[campo]))}"></circle>`;
  }).join("");
  return (
    `<div class="linha-chart-titulo">${esc(titulo)}</div>` +
    `<svg viewBox="0 0 ${w} ${h}" class="linha-svg">` +
    `<line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" class="linha-eixo"></line>` +
    `<path d="${areaD}" fill="${cor}" opacity="0.1"></path>` +
    `<path d="${pathD}" fill="none" stroke="${cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>` +
    `<circle cx="${xUltimo.toFixed(1)}" cy="${escalaY(ultimo[campo]).toFixed(1)}" r="4" fill="${cor}" stroke="var(--panel)" stroke-width="2"></circle>` +
    `<text x="${xUltimo.toFixed(1)}" y="${Math.max(12, escalaY(ultimo[campo]) - 10).toFixed(1)}" text-anchor="end" class="linha-label-final">${esc(formatador(ultimo[campo]))}</text>` +
    `<text x="${padL}" y="${h - 6}" class="linha-eixo-label">${dataBR(pontos[0].data)}</text>` +
    `<text x="${w - padR}" y="${h - 6}" text-anchor="end" class="linha-eixo-label">${dataBR(pontos[pontos.length - 1].data)}</text>` +
    pontosHtml +
    `</svg>`
  );
}

function renderGraficoCompras() {
  const el = document.getElementById("dash-grafico-compras");
  const pontos = computarComprasUltimos30Dias();
  const semDados = pontos.every((p) => p.qtd === 0);
  if (semDados) {
    el.innerHTML = '<div class="empty">Nenhuma compra nos últimos 30 dias.</div>';
    return;
  }
  el.innerHTML =
    `<div class="linhas-grid">` +
    `<div>${svgGraficoLinha(pontos, "qtd", CORES_CATEGORICAS[0], (v) => String(v), "Quantidade de compras por dia")}</div>` +
    `<div>${svgGraficoLinha(pontos, "valor", CORES_CATEGORICAS[1], (v) => moeda(v), "Valor gasto por dia")}</div>` +
    `</div>`;
  el.querySelectorAll(".ponto-linha").forEach((ponto) => {
    ponto.addEventListener("mousemove", (e) => mostrarTooltipViz(e, ponto.dataset.tip));
    ponto.addEventListener("mouseleave", esconderTooltipViz);
  });
}

document.getElementById("dash-filtro-de").addEventListener("change", (e) => {
  STATE.filtroDashDe = e.target.value;
  STATE.paginaDashTransacoes = 1;
  renderDashboard();
});
document.getElementById("dash-filtro-ate").addEventListener("change", (e) => {
  STATE.filtroDashAte = e.target.value;
  STATE.paginaDashTransacoes = 1;
  renderDashboard();
});
document.getElementById("dash-filtro-tipo").addEventListener("change", (e) => {
  STATE.filtroDashTipo = e.target.value;
  STATE.paginaDashTransacoes = 1;
  renderDashboard();
});
document.getElementById("dash-filtro-banco").addEventListener("change", (e) => {
  STATE.filtroDashBanco = e.target.value;
  STATE.paginaDashTransacoes = 1;
  renderDashboard();
});
document.getElementById("dash-filtro-categoria").addEventListener("change", (e) => {
  STATE.filtroDashCategoria = e.target.value;
  STATE.filtroDashCategoriasOutras = null;
  STATE.paginaDashTransacoes = 1;
  renderDashboard();
});
document.getElementById("btn-dash-limpar-selecao").addEventListener("click", () => {
  STATE.filtroDashCategoria = "";
  STATE.filtroDashCategoriasOutras = null;
  document.getElementById("dash-filtro-categoria").value = "";
  STATE.paginaDashTransacoes = 1;
  renderDashboard();
});

function renderDashboard() {
  const d = calcularDashboard();
  document.getElementById("kpi-grid").innerHTML =
    kpiCard("Saldo atual", moeda(d.saldoAtual), d.saldoAtual >= 0) +
    kpiCard("Saldo previsto", moeda(d.saldoPrevisto), d.saldoPrevisto >= 0) +
    kpiCard("Gasto sugerido / dia", moeda(d.gastoSugerido) + ` <small>(${d.diasRestantes} dias)</small>`, d.gastoSugerido >= 0) +
    kpiCard("% da renda gasta no mês", d.percentualRendaGasta.toFixed(1) + "%", d.percentualRendaGasta <= 100) +
    kpiCard("Gasto permitido até hoje", moeda(d.gastoPermitidoAteHoje), true) +
    kpiCard("Parcelas futuras no cartão", moeda(d.parcelasCartaoFuturas), true);

  const listaPeriodo = movimentacoesNoPeriodo(STATE.filtroDashDe, STATE.filtroDashAte);
  preencherFiltrosDash(listaPeriodo);
  const listaFiltrada = movimentacoesFiltradasDash();
  renderDashPeriodoKpis(listaFiltrada);
  renderGraficoCategorias("dash-grafico-categorias", agruparPorCategoria(listaFiltrada, "Saida"), "Total gasto", "Nenhum gasto no período selecionado.");
  renderGraficoCategorias("dash-grafico-entradas", agruparPorCategoria(listaFiltrada, "Entrada"), "Total recebido", "Nenhuma entrada no período selecionado.");
  renderTransacoesDash(transacoesListaDash(listaFiltrada));
  renderGraficoCompras();
}

/* ══════════════ LANÇAMENTOS ══════════════ */

document.getElementById("btn-novo-lancamento-tela").addEventListener("click", () => abrirModalNovoLancamento());

function abrirModalEdicaoLancamento(id) {
  const lanc = STATE.lancamentos.find((l) => l.id === id);
  if (!lanc) return mostrarToast("Lançamento não encontrado.", true);
  document.getElementById("edit-lanc-id").value = lanc.id;
  document.getElementById("edit-lanc-nome").value = lanc.nome;
  document.getElementById("edit-lanc-tipo").value = lanc.tipo;
  document.getElementById("edit-lanc-categoria").value = lanc.categoria;
  document.getElementById("excluir-lanc-area").classList.add("hidden");
  document.getElementById("btn-excluir-lanc").textContent = "Excluir";
  document.getElementById("btn-salvar-edicao-lanc").classList.remove("hidden");
  document.getElementById("modal-editar").classList.add("active");
}
function fecharModalEdicaoLancamento() {
  document.getElementById("modal-editar").classList.remove("active");
}
document.getElementById("btn-cancelar-edicao-lanc").addEventListener("click", fecharModalEdicaoLancamento);
document.getElementById("modal-editar").addEventListener("click", (e) => {
  if (e.target.id === "modal-editar") fecharModalEdicaoLancamento();
});

document.getElementById("btn-salvar-edicao-lanc").addEventListener("click", async () => {
  const id = document.getElementById("edit-lanc-id").value;
  const nome = document.getElementById("edit-lanc-nome").value.trim();
  const tipo = document.getElementById("edit-lanc-tipo").value;
  const categoria = document.getElementById("edit-lanc-categoria").value.trim();
  if (!nome) return mostrarToast("O nome não pode ficar em branco.", true);
  if (!categoria) return mostrarToast("A categoria não pode ficar em branco.", true);

  const atual = STATE.lancamentos.find((l) => l.id === id);
  if (!atual) return mostrarToast("Lançamento não encontrado.", true);

  const alteracoes = [];
  if (atual.nome !== nome) alteracoes.push({ campo: "Nome", antes: atual.nome, depois: nome });
  if (atual.tipo !== tipo) alteracoes.push({ campo: "Tipo", antes: atual.tipo, depois: tipo });
  if (atual.categoria !== categoria) alteracoes.push({ campo: "Categoria", antes: atual.categoria, depois: categoria });

  if (!alteracoes.length) {
    mostrarToast("Nenhuma alteração encontrada — os dados já eram esses.");
    fecharModalEdicaoLancamento();
    return;
  }

  try {
    await updateDoc(doc(db, "lancamentos", id), { nome, tipo, categoria });
    for (const a of alteracoes) {
      await addDoc(collection(db, "historico"), {
        lancamentoId: id, nomeLancamento: nome, campo: a.campo,
        valorAnterior: String(a.antes), valorNovo: String(a.depois),
        tipoAlteracao: "Edição", dataHora: serverTimestamp()
      });
    }
    mostrarToast(`Lançamento atualizado (${alteracoes.length} campo(s) alterado(s)).`);
    fecharModalEdicaoLancamento();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

// Excluir lançamento. Sem uso: confirma e apaga. Em uso: o primeiro clique
// mostra onde ele é usado e pede o lançamento que vai receber tudo
// (movimentações, sugestões do Jev, recorrentes, compras parceladas e regras
// do banco); o segundo clique move e apaga. Assim nada fica "(excluído)".
// "Importado do banco" não pode ser excluído: a sincronização depende dele.
function usosDoLancamento(id) {
  return {
    movimentacoes: STATE.movimentacoes.filter((m) => m.lancamentoId === id),
    sugestoes: STATE.movimentacoes.filter((m) => m.sugestaoJev && m.sugestaoJev.lancamentoId === id),
    recorrentes: STATE.recorrentes.filter((r) => r.lancamentoId === id),
    compras: STATE.comprasParceladas.filter((c) => c.lancamentoId === id),
    regras: STATE.regrasCategorizacaoOF.filter((r) => r.lancamentoId === id)
  };
}
function descreverUsos(u) {
  const partes = [];
  if (u.movimentacoes.length) partes.push(`${u.movimentacoes.length} movimentação(ões)`);
  if (u.recorrentes.length) partes.push(`${u.recorrentes.length} custo(s) recorrente(s)`);
  if (u.compras.length) partes.push(`${u.compras.length} compra(s) parcelada(s)`);
  if (u.regras.length) partes.push(`${u.regras.length} regra(s) do banco`);
  if (u.sugestoes.length) partes.push(`${u.sugestoes.length} sugestão(ões) do Jev`);
  return partes.join(", ");
}

document.getElementById("btn-excluir-lanc").addEventListener("click", async () => {
  const id = document.getElementById("edit-lanc-id").value;
  const atual = STATE.lancamentos.find((l) => l.id === id);
  if (!atual) return mostrarToast("Lançamento não encontrado.", true);
  if (atual.nome === "Importado do banco") {
    return mostrarToast("Este lançamento é usado pela sincronização do banco e não pode ser excluído.", true);
  }
  const usos = usosDoLancamento(id);
  const resumoUsos = descreverUsos(usos);
  const area = document.getElementById("excluir-lanc-area");
  const selDestino = document.getElementById("excluir-lanc-destino");

  if (resumoUsos && area.classList.contains("hidden")) {
    const outros = STATE.lancamentos
      .filter((l) => l.id !== id && l.nome !== "Importado do banco")
      .sort((a, b) => (a.tipo === atual.tipo ? 0 : 1) - (b.tipo === atual.tipo ? 0 : 1) || String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    selDestino.innerHTML = '<option value="">— Escolha o lançamento —</option>' + outros.map((l) =>
      `<option value="${l.id}">${esc(l.nome)} (${esc(rotuloTipo(l.tipo))} — ${esc(l.categoria || "")})</option>`).join("");
    document.getElementById("excluir-lanc-uso").textContent =
      `"${atual.nome}" está em uso em ${resumoUsos}. Escolha para qual lançamento passar tudo antes de excluir.`;
    area.classList.remove("hidden");
    // Modo excluir: "Salvar" some pra não ter dois botões de confirmar (em
    // 2026-12-07 ele escolheu o destino e clicou Salvar, que só grava
    // nome/tipo/categoria e respondeu "os dados já eram esses").
    document.getElementById("btn-salvar-edicao-lanc").classList.add("hidden");
    document.getElementById("btn-excluir-lanc").textContent = "Mover e excluir";
    return;
  }

  const destinoId = resumoUsos ? selDestino.value : "";
  const destino = destinoId ? STATE.lancamentos.find((l) => l.id === destinoId) : null;
  if (resumoUsos && !destino) return mostrarToast("Escolha para qual lançamento passar tudo.", true);
  const pergunta = destino
    ? `Passar ${resumoUsos} de "${atual.nome}" para "${destino.nome}" e excluir "${atual.nome}"? Isso fica registrado no Histórico de Alterações.`
    : `Excluir o lançamento "${atual.nome}"? Ele não está em uso. Isso fica registrado no Histórico de Alterações.`;
  if (!(await confirmar(pergunta, { textoConfirmar: destino ? "Mover e excluir" : "Excluir" }))) return;

  try {
    if (destino) {
      const escritas = [
        ...usos.movimentacoes.map((m) => ["movimentacoes", m.id, { lancamentoId: destinoId }]),
        ...usos.sugestoes.filter((m) => m.lancamentoId !== id).map((m) => ["movimentacoes", m.id, { sugestaoJev: { ...m.sugestaoJev, lancamentoId: destinoId } }]),
        ...usos.recorrentes.map((r) => ["recorrentes", r.id, { lancamentoId: destinoId }]),
        ...usos.compras.map((c) => ["comprasParceladas", c.id, { lancamentoId: destinoId }]),
        ...usos.regras.map((r) => ["regrasCategorizacaoOF", r.id, { lancamentoId: destinoId }])
      ];
      // Movimentação que tinha este lançamento E sugestão apontando pra ele:
      // a sugestão também passa pro destino.
      usos.sugestoes.filter((m) => m.lancamentoId === id).forEach((m) => {
        const e = escritas.find((x) => x[0] === "movimentacoes" && x[1] === m.id);
        e[2].sugestaoJev = { ...m.sugestaoJev, lancamentoId: destinoId };
      });
      for (let i = 0; i < escritas.length; i += 400) {
        const batch = writeBatch(db);
        escritas.slice(i, i + 400).forEach(([col, docId, dados]) => batch.update(doc(db, col, docId), dados));
        await batch.commit();
      }
    }
    await addDoc(collection(db, "historico"), {
      lancamentoId: id, nomeLancamento: atual.nome, campo: "Lançamento",
      valorAnterior: `${atual.nome} (${rotuloTipo(atual.tipo)} — ${atual.categoria || ""})`,
      valorNovo: destino ? `(excluído; ${resumoUsos} passaram para "${destino.nome}")` : "(excluído)",
      tipoAlteracao: "Exclusão", dataHora: serverTimestamp()
    });
    await deleteDoc(doc(db, "lancamentos", id));
    mostrarToast(destino ? `"${atual.nome}" excluído; tudo passou para "${destino.nome}".` : `"${atual.nome}" excluído.`);
    fecharModalEdicaoLancamento();
  } catch (err) {
    mostrarToast("Não foi possível excluir: " + err.message, true);
  }
});

/* ══════════════ MOVIMENTAÇÕES ══════════════ */

// Lógica central de criar movimentação — usada tanto pelo formulário da
// aba Movimentações quanto pelo modal de Ação Rápida.
// Uma movimentação com categoria de fatura não aparece em Movimentações (ia
// contar o mesmo gasto duas vezes) — ela vive na aba Cartão de Crédito. Quem
// salva PRECISA ser avisado disso na hora, senão parece que o app engoliu o
// lançamento: foi exatamente o que aconteceu até 05/09/2026, quando 12
// registros ficaram invisíveis em todas as telas sem ninguém entender por quê.
function avisoDestinoFatura(lancamentoId) {
  const l = mapaLancamentos()[lancamentoId];
  if (!l || !CATEGORIAS_FATURA_CARTAO.includes(l.categoria)) return "";
  return ` Como a categoria é "${l.categoria}", ela aparece na aba Cartão de Crédito (em "Pagamentos de fatura"), não em Movimentações — assim o gasto do cartão não é contado duas vezes.`;
}

async function criarMovimentacao({ lancamentoId, data, valor, pago, responsavel }) {
  if (!lancamentoId) { mostrarToast("Cadastre um lançamento primeiro.", true); return false; }
  if (!data || !valor) { mostrarToast("Preencha data e valor.", true); return false; }
  try {
    await addDoc(collection(db, "movimentacoes"), {
      lancamentoId, data, valor, pago, responsavel, origem: "Manual", cartaoId: null, compraParceladaId: null, createdAt: serverTimestamp()
    });
    mostrarToast("Movimentação adicionada!" + avisoDestinoFatura(lancamentoId));
    return true;
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
    return false;
  }
}

document.getElementById("btn-nova-movimentacao").addEventListener("click", () => abrirModalAcaoRapida("movimentacao"));

async function alternarPagamento(id, novoPago) {
  try {
    await updateDoc(doc(db, "movimentacoes", id), { pago: novoPago });
  } catch (err) {
    mostrarToast("Não foi possível atualizar: " + err.message, true);
  }
}

// Texto do aviso "veio do Open Finance" — usado tanto no modo visualização
// quanto no modo edição do modal, pra não duplicar a lógica.
function textoInfoMovimentacao(mov) {
  if (mov.origem !== "Open Finance") return "";
  const partes = [mov.previsao === true
    ? `Previsão de parcela futura (${mov.instituicao || "banco"}) — ainda não aconteceu de verdade`
    : `Importada do banco ${mov.instituicao || ""}`.trim()];
  if (mov.descricaoOrigem) partes.push(`descrição${mov.previsao === true ? " estimada" : " original"}: "${mov.descricaoOrigem}"`);
  if (mov.parcelaAtual) partes.push(`parcela ${mov.parcelaAtual}${mov.parcelaTotal ? "/" + mov.parcelaTotal : ""}`);
  if (mov.dataTransacaoReal && mov.dataTransacaoReal !== mov.data) partes.push(`comprado em ${dataBR(mov.dataTransacaoReal)}, data aqui é o vencimento da fatura`);
  const nomeLancJev = (id) => ((STATE.lancamentos.find((l) => l.id === id) || {}).nome || "(excluído)");
  if (mov.categorizadoPor === "jev") {
    partes.push(`categorizada pelo Jev (${Math.round((Number(mov.jevProbabilidade) || 0) * 100)}% de certeza) — se estiver errado, edite e escolha o certo (aí vira regra)`);
  } else if (mov.revisado !== true && mov.sugestaoJev && mov.sugestaoJev.lancamentoId) {
    partes.push(`sugestão do Jev: ${nomeLancJev(mov.sugestaoJev.lancamentoId)} (${Math.round((Number(mov.sugestaoJev.probabilidade) || 0) * 100)}%), já marcada ao editar`);
  }
  if (mov.previsao === true) {
    partes.push("quando essa parcela realmente cair no banco, o sistema atualiza esta linha sozinho — não precisa apagar.");
  } else {
    partes.push(mov.revisado === true ? "já revisada." : "escolha o lançamento certo abaixo pra dizer do que se trata (a próxima transação parecida já entra categorizada sozinha).");
  }
  return partes.join(" — ");
}

// O modal sempre ABRE em modo visualização (dado só-leitura) — "editar" é
// uma ação explícita via o botão lápis, não o estado padrão (crença: "a
// tela mostra dado; editar é uma ação explícita"). Já deixamos os campos de
// edição preenchidos aqui também, pra ficarem prontos na hora se o usuário
// clicar em Editar.
function abrirModalMovimentacao(id) {
  const mov = STATE.movimentacoes.find((m) => m.id === id);
  if (!mov) return mostrarToast("Movimentação não encontrada.", true);
  preencherSelectsLancamento();
  preencherSelectsPessoa();
  const mapaLanc = mapaLancamentos();

  document.getElementById("edit-mov-id").value = mov.id;
  // Ainda a revisar com sugestão do Jev: a edição já abre com ela marcada —
  // salvar confirma (e ensina a regra, como qualquer categorização sua).
  const sugestaoJevValida = mov.revisado !== true && mov.sugestaoJev && mapaLanc[mov.sugestaoJev.lancamentoId];
  definirComboLancamento("edit-mov-lancamento", sugestaoJevValida ? mov.sugestaoJev.lancamentoId : mov.lancamentoId);
  document.getElementById("edit-mov-data").value = mov.data;
  document.getElementById("edit-mov-valor").value = mov.valor;
  document.getElementById("edit-mov-pago").value = mov.pago ? "true" : "false";
  garantirOpcaoPessoa("edit-mov-responsavel", mov.responsavel || "");

  const texto = textoInfoMovimentacao(mov);
  const temInfo = mov.origem === "Open Finance";
  const infoEl = document.getElementById("edit-mov-info");
  infoEl.textContent = texto;
  infoEl.classList.toggle("hidden", !temInfo);

  document.getElementById("ver-mov-lancamento").textContent = mapaLanc[mov.lancamentoId] ? rotuloLancamento(mapaLanc[mov.lancamentoId]) : "(excluído)";
  document.getElementById("ver-mov-data").textContent = dataBR(mov.data);
  document.getElementById("ver-mov-valor").textContent = moeda(mov.valor);
  document.getElementById("ver-mov-responsavel").textContent = mov.responsavel || "— Não informado —";
  document.getElementById("ver-mov-situacao").textContent = mov.pago ? "Pago" : "Não pago";
  const verInfoEl = document.getElementById("ver-mov-info");
  verInfoEl.textContent = texto;
  verInfoEl.classList.toggle("hidden", !temInfo);

  document.getElementById("mov-modo-visualizar").classList.remove("hidden");
  document.getElementById("mov-modo-editar").classList.add("hidden");
  document.getElementById("modal-editar-mov").classList.add("active");
}
function entrarModoEdicaoMov() {
  document.getElementById("mov-modo-visualizar").classList.add("hidden");
  document.getElementById("mov-modo-editar").classList.remove("hidden");
}
function fecharModalMovimentacao() {
  document.getElementById("modal-editar-mov").classList.remove("active");
}
document.getElementById("btn-editar-mov").addEventListener("click", entrarModoEdicaoMov);
document.getElementById("btn-fechar-visualizar-mov").addEventListener("click", fecharModalMovimentacao);
document.getElementById("btn-cancelar-edicao-mov").addEventListener("click", () => {
  // Volta pro modo visualização em vez de fechar o modal — reabre com os
  // dados originais do Firestore, descartando com segurança qualquer edição
  // não salva (evita ficar com campo "meio editado" se reabrir de novo).
  abrirModalMovimentacao(document.getElementById("edit-mov-id").value);
});
document.getElementById("modal-editar-mov").addEventListener("click", (e) => {
  if (e.target.id === "modal-editar-mov") fecharModalMovimentacao();
});

document.getElementById("btn-salvar-edicao-mov").addEventListener("click", async () => {
  const id = document.getElementById("edit-mov-id").value;
  const lancamentoId = document.getElementById("edit-mov-lancamento").value;
  const data = document.getElementById("edit-mov-data").value;
  const valor = Number(document.getElementById("edit-mov-valor").value);
  const pago = document.getElementById("edit-mov-pago").value === "true";
  const responsavel = document.getElementById("edit-mov-responsavel").value.trim();

  if (!lancamentoId) return mostrarToast("Selecione um lançamento.", true);
  if (!data || !valor) return mostrarToast("Preencha data e valor.", true);

  const atual = STATE.movimentacoes.find((m) => m.id === id);
  if (!atual) return mostrarToast("Movimentação não encontrada.", true);
  const mapaLanc = mapaLancamentos();

  const nomeAntes = (mapaLanc[atual.lancamentoId] || {}).nome || "(excluído)";
  const nomeDepois = (mapaLanc[lancamentoId] || {}).nome || "(excluído)";
  const situacaoAntes = atual.pago ? "Pago" : "Não pago";
  const situacaoDepois = pago ? "Pago" : "Não pago";

  const alteracoes = [];
  if (nomeAntes !== nomeDepois) alteracoes.push({ campo: "Lançamento", antes: nomeAntes, depois: nomeDepois });
  if (atual.data !== data) alteracoes.push({ campo: "Data", antes: dataBR(atual.data), depois: dataBR(data) });
  if (Number(atual.valor) !== valor) alteracoes.push({ campo: "Valor", antes: moeda(atual.valor), depois: moeda(valor) });
  if (situacaoAntes !== situacaoDepois) alteracoes.push({ campo: "Situação", antes: situacaoAntes, depois: situacaoDepois });
  if ((atual.responsavel || "") !== responsavel) alteracoes.push({ campo: "Responsável", antes: atual.responsavel || "—", depois: responsavel || "—" });

  if (!alteracoes.length) {
    mostrarToast("Nenhuma alteração encontrada — os dados já eram esses.");
    fecharModalMovimentacao();
    return;
  }

  const dadosAtualizar = { lancamentoId, data, valor, pago, responsavel };
  // Abrir o modal e salvar já conta como "revisado" pra transações vindas
  // do Open Finance — é o gesto de "olhei e disse do que se trata".
  if (atual.origem === "Open Finance" && atual.revisado !== true) {
    dadosAtualizar.revisado = true;
  }
  // Sugestão do Jev já foi vista (aceita ou trocada), e uma escolha do Jev
  // que você corrigiu deixa de ser "pelo Jev".
  if (atual.sugestaoJev) dadosAtualizar.sugestaoJev = null;
  if (atual.categorizadoPor === "jev" && atual.lancamentoId !== lancamentoId) {
    dadosAtualizar.categorizadoPor = null;
    dadosAtualizar.jevProbabilidade = null;
  }

  // Escrita otimista (crença #11): fecha o modal e avisa sucesso NA HORA —
  // não espera o Firestore confirmar com o servidor. A lista se atualiza
  // sozinha via onSnapshot assim que a escrita entra no cache local (que é
  // imediato, bem antes da rodada de rede terminar). Só volta com um toast
  // de erro se a escrita realmente falhar — não trava a tela por causa de
  // uma internet lenta pra uma edição que quase nunca dá errado.
  mostrarToast(`Movimentação atualizada (${alteracoes.length} campo(s) alterado(s)).`);
  fecharModalMovimentacao();

  try {
    await updateDoc(doc(db, "movimentacoes", id), dadosAtualizar);
    for (const a of alteracoes) {
      await addDoc(collection(db, "historico"), {
        lancamentoId, nomeLancamento: nomeDepois, campo: a.campo,
        valorAnterior: String(a.antes), valorNovo: String(a.depois),
        tipoAlteracao: "Edição de movimentação", dataHora: serverTimestamp()
      });
    }
    // Se veio do Open Finance e o lançamento mudou, "aprende" a regra: da
    // próxima vez que cair uma transação com essa mesma chave (CNPJ do
    // estabelecimento, ou descrição quando não tem CNPJ), já entra
    // categorizada sozinha.
    if (atual.origem === "Open Finance" && atual.chaveCategorizador && atual.lancamentoId !== lancamentoId) {
      await garantirRegraCategorizacao(atual.chaveCategorizador, lancamentoId, atual.descricaoOrigem, valor);
    }
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

document.getElementById("btn-excluir-mov").addEventListener("click", async () => {
  const id = document.getElementById("edit-mov-id").value;
  if (!(await confirmar("Excluir esta movimentação? Isso fica registrado no Histórico de Alterações."))) return;
  const atual = STATE.movimentacoes.find((m) => m.id === id);
  if (!atual) return;
  const mapaLanc = mapaLancamentos();
  const nomeLanc = (mapaLanc[atual.lancamentoId] || {}).nome || "(excluído)";
  const resumo = `${dataBR(atual.data)} — ${moeda(atual.valor)}`;

  // Escrita otimista (crença #11): mesma lógica do salvar — avisa e fecha
  // na hora, sem esperar o Firestore confirmar a exclusão com o servidor.
  mostrarToast("Movimentação excluída.");
  fecharModalMovimentacao();

  try {
    await addDoc(collection(db, "historico"), {
      lancamentoId: atual.lancamentoId, nomeLancamento: nomeLanc, campo: "Movimentação",
      valorAnterior: resumo, valorNovo: "(excluída)", tipoAlteracao: "Exclusão", dataHora: serverTimestamp()
    });
    await deleteDoc(doc(db, "movimentacoes", id));
  } catch (err) {
    mostrarToast("Não foi possível excluir: " + err.message, true);
  }
});

/* ══════════════ CARTÃO DE CRÉDITO ══════════════ */

function abrirModalNovoCartao() {
  ["cartao-nome", "cartao-limite", "cartao-fechamento", "cartao-vencimento"].forEach((id) => (document.getElementById(id).value = ""));
  document.getElementById("modal-novo-cartao").classList.add("active");
}
function fecharModalNovoCartao() {
  document.getElementById("modal-novo-cartao").classList.remove("active");
}
document.getElementById("btn-novo-cartao-tela").addEventListener("click", abrirModalNovoCartao);
document.getElementById("btn-cancelar-novo-cartao").addEventListener("click", fecharModalNovoCartao);
document.getElementById("modal-novo-cartao").addEventListener("click", (e) => {
  if (e.target.id === "modal-novo-cartao") fecharModalNovoCartao();
});
document.getElementById("btn-nova-compra-parcelada").addEventListener("click", () => abrirModalAcaoRapida("compra"));

document.getElementById("btn-add-cartao").addEventListener("click", async () => {
  const nome = document.getElementById("cartao-nome").value.trim();
  const limiteTotal = Number(document.getElementById("cartao-limite").value);
  const diaFechamento = Number(document.getElementById("cartao-fechamento").value);
  const diaVencimento = Number(document.getElementById("cartao-vencimento").value);
  if (!nome || !limiteTotal || !diaFechamento || !diaVencimento) return mostrarToast("Preencha todos os campos do cartão.", true);
  if (diaFechamento < 1 || diaFechamento > 31 || diaVencimento < 1 || diaVencimento > 31) {
    return mostrarToast("Dia de fechamento/vencimento inválido (1 a 31).", true);
  }
  try {
    await addDoc(collection(db, "cartoes"), { nome, limiteTotal, diaFechamento, diaVencimento, ativo: true, createdAt: serverTimestamp() });
    mostrarToast("Cartão cadastrado!");
    fecharModalNovoCartao();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

// Escrita em lote (compra + todas as parcelas de uma vez): não depende de
// runTransaction porque não há dois usuários disputando o mesmo limite ao
// mesmo tempo neste sistema pessoal — a checagem de limite é informativa,
// não uma trava contra corrida. Usada tanto pelo formulário da aba Cartão
// de Crédito quanto pelo modal de Ação Rápida.
async function criarCompraParcelada({ cartaoId, lancamentoId, descricao, responsavel, valorTotal, numParcelas, dataCompra }) {
  if (!cartaoId) { mostrarToast("Cadastre um cartão primeiro.", true); return false; }
  if (!lancamentoId) { mostrarToast("Cadastre um lançamento primeiro.", true); return false; }
  if (!descricao) { mostrarToast("Descreva a compra.", true); return false; }
  if (!valorTotal || !numParcelas || !dataCompra) { mostrarToast("Preencha valor, parcelas e data da compra.", true); return false; }
  if (numParcelas < 1 || numParcelas > 60) { mostrarToast("Número de parcelas inválido (1 a 60).", true); return false; }

  const cartao = buscarCartaoUnificado(cartaoId);
  if (!cartao) { mostrarToast("Cartão não encontrado.", true); return false; }
  const ehCartaoOpenFinance = cartao.origemCartao === "openFinance";

  // Cartão manual: valida contra o limite que você mesmo cadastrou (soma
  // das parcelas ainda não pagas). Cartão via Open Finance: não valida
  // aqui — o banco já controla o limite de verdade, e este lançamento é só
  // uma PREVISÃO sua até a compra realmente acontecer no extrato.
  if (!ehCartaoOpenFinance) {
    const limiteDisponivel = (Number(cartao.limiteTotal) || 0) - calcularLimiteUtilizado(cartaoId);
    if (valorTotal > limiteDisponivel) {
      mostrarToast("Limite insuficiente nesse cartão. Disponível: " + moeda(limiteDisponivel), true);
      return false;
    }
  }

  // Dia de vencimento: cartão manual usa o dia fixo cadastrado. Cartão via
  // Open Finance raramente informa um "dia de fechamento" fixo (o banco só
  // manda a próxima data de vencimento conhecida), então estima o dia a
  // partir dela — e como não sabe o fechamento, assume que a compra entra
  // na fatura do mês seguinte (mais seguro que supor "deste mês").
  const dCompra = parseDataLocal(dataCompra);
  const diaVencimentoEfetivo = ehCartaoOpenFinance
    ? (cartao.dataVencimento ? parseDataLocal(cartao.dataVencimento).getDate() : dCompra.getDate())
    : Number(cartao.diaVencimento);
  const ciclo = ehCartaoOpenFinance
    ? { ano: dCompra.getFullYear(), mes: dCompra.getMonth() + 1 }
    : calcularCicloInicial(dataCompra, Number(cartao.diaFechamento));
  const dadosExtrasOpenFinance = ehCartaoOpenFinance
    ? { instituicao: cartao.instituicao, contaTipo: "cartao" }
    : {};

  try {
    const batch = writeBatch(db);
    const compraRef = doc(collection(db, "comprasParceladas"));
    batch.set(compraRef, { cartaoId, lancamentoId, descricao, responsavel, valorTotal, numParcelas, dataCompra, dataRegistro: serverTimestamp() });

    const valorParcela = arredondar2(valorTotal / numParcelas);

    for (let i = 0; i < numParcelas; i++) {
      const mesRef = new Date(ciclo.ano, ciclo.mes + i, 1);
      const vencimento = calcularProximoVencimento(diaVencimentoEfetivo, mesRef);
      const valorDaParcela = i === numParcelas - 1
        ? arredondar2(valorTotal - valorParcela * (numParcelas - 1))
        : valorParcela;
      const movRef = doc(collection(db, "movimentacoes"));
      batch.set(movRef, {
        lancamentoId, data: vencimento, valor: valorDaParcela, pago: false, responsavel,
        origem: `Cartao ${i + 1}/${numParcelas}`, cartaoId, compraParceladaId: compraRef.id,
        ...dadosExtrasOpenFinance, createdAt: serverTimestamp()
      });
    }

    await batch.commit();
    mostrarToast(`${numParcelas} parcela(s) de ${moeda(valorParcela)} lançada(s) em Movimentações.`);
    return true;
  } catch (err) {
    mostrarToast("Não foi possível lançar a compra: " + err.message, true);
    return false;
  }
}

/* ══════════════ AÇÃO RÁPIDA (botão + na barra inferior) ══════════════ */

document.querySelectorAll("#qa-tabs .qa-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#qa-tabs .qa-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".qa-form").forEach((f) => f.classList.add("hidden"));
    document.getElementById(`qa-form-${btn.dataset.qaTipo}`).classList.remove("hidden");
  });
});

// "tipoInicial" deixa a aba certa já selecionada quando o botão de "+" de
// uma tela específica (Movimentações, Cartão, Recorrentes) abre este modal
// — "movimentacao" é o padrão, usado pelo botão flutuante genérico.
function abrirModalAcaoRapida(tipoInicial) {
  preencherSelectsLancamento();
  preencherSelectsPessoa();
  preencherSelectCartoes();

  const tipos = ["movimentacao", "compra", "recorrente"];
  const indiceInicial = Math.max(0, tipos.indexOf(tipoInicial));
  document.querySelectorAll("#qa-tabs .qa-tab").forEach((b, i) => b.classList.toggle("active", i === indiceInicial));
  document.querySelectorAll(".qa-form").forEach((f, i) => f.classList.toggle("hidden", i !== indiceInicial));

  document.getElementById("qa-mov-data").valueAsDate = new Date();
  document.getElementById("qa-mov-valor").value = "";
  document.getElementById("qa-mov-pago").value = "false";
  document.getElementById("qa-mov-responsavel").value = "";

  document.getElementById("qa-compra-data").valueAsDate = new Date();
  document.getElementById("qa-compra-descricao").value = "";
  document.getElementById("qa-compra-responsavel").value = "";
  document.getElementById("qa-compra-valor").value = "";
  document.getElementById("qa-compra-parcelas").value = "1";

  document.getElementById("qa-rec-inicio").valueAsDate = new Date();
  document.getElementById("qa-rec-valor").value = "";
  document.getElementById("qa-rec-dia").value = "";

  document.getElementById("modal-acao-rapida").classList.add("active");
}
function fecharModalAcaoRapida() {
  document.getElementById("modal-acao-rapida").classList.remove("active");
}
document.getElementById("btn-acao-rapida").addEventListener("click", () => abrirModalAcaoRapida());
document.getElementById("btn-cancelar-acao-rapida").addEventListener("click", fecharModalAcaoRapida);
document.getElementById("modal-acao-rapida").addEventListener("click", (e) => {
  if (e.target.id === "modal-acao-rapida") fecharModalAcaoRapida();
});

document.getElementById("btn-salvar-acao-rapida").addEventListener("click", async () => {
  const tipoAtivo = document.querySelector("#qa-tabs .qa-tab.active").dataset.qaTipo;
  let ok = false;

  if (tipoAtivo === "movimentacao") {
    ok = await criarMovimentacao({
      lancamentoId: document.getElementById("qa-mov-lancamento").value,
      data: document.getElementById("qa-mov-data").value,
      valor: Number(document.getElementById("qa-mov-valor").value),
      pago: document.getElementById("qa-mov-pago").value === "true",
      responsavel: document.getElementById("qa-mov-responsavel").value
    });
  } else if (tipoAtivo === "compra") {
    ok = await criarCompraParcelada({
      cartaoId: document.getElementById("qa-compra-cartao").value,
      lancamentoId: document.getElementById("qa-compra-lancamento").value,
      descricao: document.getElementById("qa-compra-descricao").value.trim(),
      responsavel: document.getElementById("qa-compra-responsavel").value,
      valorTotal: Number(document.getElementById("qa-compra-valor").value),
      numParcelas: Number(document.getElementById("qa-compra-parcelas").value),
      dataCompra: document.getElementById("qa-compra-data").value
    });
  } else if (tipoAtivo === "recorrente") {
    ok = await criarRecorrente({
      lancamentoId: document.getElementById("qa-rec-lancamento").value,
      valor: Number(document.getElementById("qa-rec-valor").value),
      dataInicio: document.getElementById("qa-rec-inicio").value,
      diaVencimento: Number(document.getElementById("qa-rec-dia").value),
      ativo: true
    });
  }

  if (ok) fecharModalAcaoRapida();
});

// Abre sozinho na primeira vez que o app carrega NESTA sessão (aba/janela
// aberta agora) — sessionStorage sobrevive a um F5 ou "puxar pra
// atualizar" na mesma aba, mas começa vazio de novo numa aba/sessão nova,
// que é exatamente o que "só ao entrar, não ao atualizar" pede. Só dispara
// depois que os lançamentos carregarem pelo menos uma vez, senão o modal
// abriria com os selects vazios.
const CHAVE_SESSAO_ACAO_RAPIDA = "finpamplona_acao_rapida_sessao";
function tentarAbrirAcaoRapidaAutomatica() {
  if (!lancamentosCarregados) return;
  if (sessionStorage.getItem(CHAVE_SESSAO_ACAO_RAPIDA)) return;
  sessionStorage.setItem(CHAVE_SESSAO_ACAO_RAPIDA, "1");
  abrirModalAcaoRapida();
}

/* ══════════════ CUSTOS RECORRENTES: criação e checagem automática ══════════════ */

// Usada tanto pelo formulário da aba Custos Recorrentes quanto pelo modal
// de Ação Rápida.
async function criarRecorrente({ lancamentoId, valor, dataInicio, diaVencimento, ativo }) {
  if (!lancamentoId) { mostrarToast("Cadastre um lançamento primeiro.", true); return false; }
  if (!valor || !dataInicio || !diaVencimento) { mostrarToast("Preencha valor, data de início e dia de vencimento.", true); return false; }
  try {
    await addDoc(collection(db, "recorrentes"), { lancamentoId, valor, dataInicio, diaVencimento, ativo, ultimoMesLancado: "", createdAt: serverTimestamp() });
    // Mesmo aviso da criação avulsa: um recorrente de categoria de fatura vai
    // gerar, todo mês, movimentação que não aparece em Movimentações.
    mostrarToast("Custo recorrente cadastrado!" + avisoDestinoFatura(lancamentoId));
    return true;
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
    return false;
  }
}

document.getElementById("btn-novo-recorrente-tela").addEventListener("click", () => abrirModalAcaoRapida("recorrente"));

async function alternarAtivoRecorrente(id, novoAtivo) {
  try {
    await updateDoc(doc(db, "recorrentes", id), { ativo: novoAtivo });
  } catch (err) {
    mostrarToast("Não foi possível atualizar: " + err.message, true);
  }
}

// Substitui o gatilho mensal do Apps Script (não existe "servidor" sem Cloud
// Functions): qualquer pessoa que abrir o app já dispara essa checagem uma
// vez, e lança os recorrentes que ainda não saíram este mês.
async function lancarRecorrentesPendentes(silencioso) {
  const hoje = new Date();
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
  const pendentes = STATE.recorrentes.filter((r) => r.ativo === true && r.ultimoMesLancado !== mesAtual);

  if (!pendentes.length) {
    if (!silencioso) mostrarToast("Nenhum custo recorrente pendente este mês.");
    return;
  }

  let lancados = 0;
  for (const r of pendentes) {
    try {
      const vencimento = calcularProximoVencimento(r.diaVencimento, hoje);
      await addDoc(collection(db, "movimentacoes"), {
        lancamentoId: r.lancamentoId, data: vencimento, valor: Number(r.valor),
        pago: false, origem: "Recorrente", cartaoId: null, compraParceladaId: null, createdAt: serverTimestamp()
      });
      await updateDoc(doc(db, "recorrentes", r.id), { ultimoMesLancado: mesAtual });
      lancados++;
    } catch (err) {
      mostrarToast("Erro ao lançar recorrente: " + err.message, true);
    }
  }
  if (lancados > 0) {
    mostrarToast(`${lancados} custo(s) recorrente(s) lançado(s)${silencioso ? " automaticamente" : ""} em Movimentações.`);
  }
}

document.getElementById("btn-lancar-pendentes").addEventListener("click", () => lancarRecorrentesPendentes(false));

function tentarAutoLancarRecorrentes() {
  if (jaVerificouRecorrentesPendentes || !recorrentesCarregados) return;
  jaVerificouRecorrentesPendentes = true;
  lancarRecorrentesPendentes(true).catch(() => {});
}

/* ══════════════ PLANOS (metas de economia) ══════════════ */

function calcularPlanoInfo(p) {
  const valorAlvo = Number(p.valorAlvo) || 0;
  const valorAcumulado = Number(p.valorAcumulado) || 0;
  const falta = arredondar2(Math.max(valorAlvo - valorAcumulado, 0));
  const pct = valorAlvo > 0 ? Math.min(100, (valorAcumulado / valorAlvo) * 100) : 0;
  const concluido = valorAlvo > 0 && valorAcumulado >= valorAlvo;
  const aporteMensal = Number(p.aportePlanejadoMensal) || 0;

  let previsaoTexto = "Defina uma meta mensal ou use o simulador abaixo.";
  if (concluido) {
    previsaoTexto = "Meta alcançada!";
  } else if (aporteMensal > 0) {
    const meses = Math.ceil(falta / aporteMensal);
    const dataPrevista = new Date();
    dataPrevista.setMonth(dataPrevista.getMonth() + meses);
    previsaoTexto = `≈ ${meses} ${meses === 1 ? "mês" : "meses"} (${dataPrevista.toLocaleDateString("pt-BR", { month: "short", year: "numeric" })})`;
  }
  return { valorAlvo, valorAcumulado, falta, pct, concluido, aporteMensal, previsaoTexto };
}

function renderPlanosKpis() {
  let totalAlvo = 0, totalAcumulado = 0;
  STATE.planos.forEach((p) => {
    totalAlvo += Number(p.valorAlvo) || 0;
    totalAcumulado += Number(p.valorAcumulado) || 0;
  });
  const totalFalta = Math.max(arredondar2(totalAlvo - totalAcumulado), 0);
  document.getElementById("planos-kpi-grid").innerHTML =
    kpiCard("Total das metas", moeda(totalAlvo), true) +
    kpiCard("Já guardado", moeda(totalAcumulado), true) +
    kpiCard("Falta guardar", moeda(totalFalta), totalFalta === 0);
}

function renderPlanos() {
  const grid = document.getElementById("planos-grid");
  renderPlanosKpis();
  if (!STATE.planos.length) {
    grid.innerHTML = '<div class="empty">Nenhum plano cadastrado ainda. Clique em "+ Novo plano" pra começar.</div>';
    return;
  }
  const ordenados = [...STATE.planos].sort((a, b) => tsParaMillis(b.createdAt) - tsParaMillis(a.createdAt));
  grid.innerHTML = ordenados.map((p) => {
    const info = calcularPlanoInfo(p);
    return (
      `<div class="plano-card">` +
      `<div class="plano-header">` +
      `<div class="plano-icone">${iconePlano(p.icone)}</div>` +
      `<div class="plano-titulo"><h3>${esc(p.nome)}</h3>` +
      `<span class="stamp ${info.concluido ? "pago" : "andamento"}">${info.concluido ? "CONCLUÍDO" : "EM ANDAMENTO"}</span></div>` +
      `<button class="btn-small" data-editar-plano="${p.id}">Editar</button>` +
      `</div>` +
      (p.descricao ? `<p class="plano-descricao">${esc(p.descricao)}</p>` : "") +
      `<div class="plano-progresso">` +
      `<div class="plano-progresso-barra"><div class="plano-progresso-fill" style="width:${info.pct}%"></div></div>` +
      `<div class="plano-progresso-legenda"><span class="pct">${info.pct.toFixed(0)}%</span><span>${moeda(info.valorAcumulado)} de ${moeda(info.valorAlvo)}</span></div>` +
      `</div>` +
      `<div class="plano-stats">` +
      `<div><span class="label">Falta</span><span class="valor">${moeda(info.falta)}</span></div>` +
      `<div><span class="label">Meta/mês</span><span class="valor">${info.aporteMensal > 0 ? moeda(info.aporteMensal) : "—"}</span></div>` +
      `<div><span class="label">Previsão</span><span class="valor" style="font-size:11px;">${info.previsaoTexto}</span></div>` +
      `</div>` +
      `<div class="plano-simulador">` +
      `<div class="sim-titulo">Simulador — quero investir mais</div>` +
      `<div class="field"><label>Guardando por mês (R$)</label>` +
      `<input type="number" step="0.01" class="sim-mensal" data-plano="${p.id}" data-falta="${info.falta}" value="${info.aporteMensal || ""}" placeholder="Ex: 200"></div>` +
      `<div class="sim-resultado" data-sim-tempo="${p.id}"></div>` +
      `<div class="field"><label>Quero conseguir em quantos meses</label>` +
      `<input type="number" step="1" min="1" class="sim-meses" data-plano="${p.id}" data-falta="${info.falta}" placeholder="Ex: 6"></div>` +
      `<div class="sim-resultado" data-sim-valor="${p.id}"></div>` +
      `</div>` +
      `<div class="plano-footer"><button class="btn btn-primary" data-abrir-aporte="${p.id}">Registrar aporte / retirada</button></div>` +
      `</div>`
    );
  }).join("");

  grid.querySelectorAll("[data-editar-plano]").forEach((btn) => {
    btn.addEventListener("click", () => abrirModalPlano(btn.dataset.editarPlano));
  });
  grid.querySelectorAll("[data-abrir-aporte]").forEach((btn) => {
    btn.addEventListener("click", () => abrirModalAporte(btn.dataset.abrirAporte));
  });
  grid.querySelectorAll(".sim-mensal").forEach((input) => {
    input.addEventListener("input", () => atualizarSimuladorTempo(input));
    atualizarSimuladorTempo(input);
  });
  grid.querySelectorAll(".sim-meses").forEach((input) => {
    input.addEventListener("input", () => atualizarSimuladorValor(input));
  });
}

function atualizarSimuladorTempo(input) {
  const falta = Number(input.dataset.falta) || 0;
  const valorMensal = Number(input.value);
  const out = document.querySelector(`[data-sim-tempo="${input.dataset.plano}"]`);
  if (!out) return;
  if (falta <= 0) { out.innerHTML = "Meta já alcançada."; return; }
  if (!valorMensal || valorMensal <= 0) { out.innerHTML = ""; return; }
  const meses = Math.ceil(falta / valorMensal);
  const dataPrevista = new Date();
  dataPrevista.setMonth(dataPrevista.getMonth() + meses);
  out.innerHTML =
    `Nesse ritmo: <strong>≈ ${meses} ${meses === 1 ? "mês" : "meses"}</strong> ` +
    `(previsão: ${dataPrevista.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}) — ` +
    `<button type="button" class="sim-usar" data-usar-mensal="${input.dataset.plano}" data-valor="${valorMensal}">usar como minha meta mensal</button>`;
  const btn = out.querySelector("[data-usar-mensal]");
  if (btn) btn.addEventListener("click", () => salvarMetaMensalPlano(btn.dataset.usarMensal, Number(btn.dataset.valor)));
}

function atualizarSimuladorValor(input) {
  const falta = Number(input.dataset.falta) || 0;
  const meses = Number(input.value);
  const out = document.querySelector(`[data-sim-valor="${input.dataset.plano}"]`);
  if (!out) return;
  if (falta <= 0) { out.innerHTML = "Meta já alcançada."; return; }
  if (!meses || meses <= 0) { out.innerHTML = ""; return; }
  const valorNecessario = arredondar2(falta / meses);
  out.innerHTML =
    `Você precisa guardar <strong>${moeda(valorNecessario)}/mês</strong> — ` +
    `<button type="button" class="sim-usar" data-usar-mensal="${input.dataset.plano}" data-valor="${valorNecessario}">usar como minha meta mensal</button>`;
  const btn = out.querySelector("[data-usar-mensal]");
  if (btn) btn.addEventListener("click", () => salvarMetaMensalPlano(btn.dataset.usarMensal, Number(btn.dataset.valor)));
}

async function salvarMetaMensalPlano(planoId, valor) {
  try {
    await updateDoc(doc(db, "planos", planoId), { aportePlanejadoMensal: valor });
    mostrarToast("Meta mensal atualizada!");
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
}

function abrirModalPlano(id) {
  const editando = !!id;
  document.getElementById("modal-plano-titulo").textContent = editando ? "Editar plano" : "Novo plano";
  document.getElementById("btn-excluir-plano").classList.toggle("hidden", !editando);
  if (editando) {
    const p = STATE.planos.find((x) => x.id === id);
    if (!p) return mostrarToast("Plano não encontrado.", true);
    document.getElementById("plano-id").value = p.id;
    document.getElementById("plano-icone").value = slugIconePlano(p.icone);
    document.getElementById("plano-nome").value = p.nome;
    document.getElementById("plano-descricao").value = p.descricao || "";
    document.getElementById("plano-valor-alvo").value = p.valorAlvo;
    document.getElementById("plano-aporte-mensal").value = p.aportePlanejadoMensal || "";
  } else {
    document.getElementById("plano-id").value = "";
    document.getElementById("plano-icone").value = "alvo";
    document.getElementById("plano-nome").value = "";
    document.getElementById("plano-descricao").value = "";
    document.getElementById("plano-valor-alvo").value = "";
    document.getElementById("plano-aporte-mensal").value = "";
  }
  renderGradeIconesPlano();
  document.getElementById("modal-plano").classList.add("active");
}

function renderGradeIconesPlano() {
  const atual = document.getElementById("plano-icone").value;
  document.getElementById("plano-icone-grade").innerHTML = Object.keys(ICONES_PLANO).map((k) => (
    `<button type="button" class="icone-opcao" data-icone-plano="${k}" title="${NOMES_ICONES_PLANO[k]}" aria-label="${NOMES_ICONES_PLANO[k]}" aria-pressed="${k === atual}">${iconePlano(k)}</button>`
  )).join("");
}

document.getElementById("plano-icone-grade").addEventListener("click", (e) => {
  const b = e.target.closest("[data-icone-plano]");
  if (!b) return;
  document.getElementById("plano-icone").value = b.dataset.iconePlano;
  renderGradeIconesPlano();
});
function fecharModalPlano() {
  document.getElementById("modal-plano").classList.remove("active");
}
document.getElementById("btn-novo-plano").addEventListener("click", () => abrirModalPlano(null));
document.getElementById("btn-cancelar-plano").addEventListener("click", fecharModalPlano);
document.getElementById("modal-plano").addEventListener("click", (e) => {
  if (e.target.id === "modal-plano") fecharModalPlano();
});

document.getElementById("btn-salvar-plano").addEventListener("click", async () => {
  const id = document.getElementById("plano-id").value;
  const icone = document.getElementById("plano-icone").value;
  const nome = document.getElementById("plano-nome").value.trim();
  const descricao = document.getElementById("plano-descricao").value.trim();
  const valorAlvo = Number(document.getElementById("plano-valor-alvo").value);
  const aportePlanejadoMensal = Number(document.getElementById("plano-aporte-mensal").value) || 0;
  if (!nome) return mostrarToast("Dê um nome pro plano.", true);
  if (!valorAlvo || valorAlvo <= 0) return mostrarToast("Informe quanto o plano vai custar.", true);
  try {
    if (id) {
      await updateDoc(doc(db, "planos", id), { icone, nome, descricao, valorAlvo, aportePlanejadoMensal });
      mostrarToast("Plano atualizado!");
    } else {
      await addDoc(collection(db, "planos"), {
        icone, nome, descricao, valorAlvo, aportePlanejadoMensal, valorAcumulado: 0, createdAt: serverTimestamp()
      });
      mostrarToast("Plano criado!");
    }
    fecharModalPlano();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

document.getElementById("btn-excluir-plano").addEventListener("click", async () => {
  const id = document.getElementById("plano-id").value;
  if (!id) return;
  if (!(await confirmar("Excluir este plano? O histórico de aportes dele também será perdido."))) return;
  try {
    await deleteDoc(doc(db, "planos", id));
    mostrarToast("Plano excluído.");
    fecharModalPlano();
  } catch (err) {
    mostrarToast("Não foi possível excluir: " + err.message, true);
  }
});

function abrirModalAporte(planoId) {
  const p = STATE.planos.find((x) => x.id === planoId);
  if (!p) return mostrarToast("Plano não encontrado.", true);
  document.getElementById("aporte-plano-id").value = planoId;
  document.getElementById("aporte-plano-nome").innerHTML = `${iconePlano(p.icone)}${esc(p.nome)}`;
  document.getElementById("aporte-tipo").value = "Aporte";
  document.getElementById("aporte-valor").value = "";
  document.getElementById("aporte-data").valueAsDate = new Date();
  document.getElementById("modal-aporte-plano").classList.add("active");
}
function fecharModalAporte() {
  document.getElementById("modal-aporte-plano").classList.remove("active");
}
document.getElementById("btn-cancelar-aporte").addEventListener("click", fecharModalAporte);
document.getElementById("modal-aporte-plano").addEventListener("click", (e) => {
  if (e.target.id === "modal-aporte-plano") fecharModalAporte();
});

document.getElementById("btn-salvar-aporte").addEventListener("click", async () => {
  const planoId = document.getElementById("aporte-plano-id").value;
  const tipo = document.getElementById("aporte-tipo").value;
  const valor = Number(document.getElementById("aporte-valor").value);
  const data = document.getElementById("aporte-data").value;
  if (!valor || valor <= 0) return mostrarToast("Informe um valor válido.", true);
  if (!data) return mostrarToast("Informe a data.", true);

  const p = STATE.planos.find((x) => x.id === planoId);
  if (!p) return mostrarToast("Plano não encontrado.", true);
  if (tipo === "Retirada" && valor > (Number(p.valorAcumulado) || 0)) {
    return mostrarToast(`Não dá pra retirar mais do que já foi guardado (${moeda(p.valorAcumulado)}).`, true);
  }

  try {
    const batch = writeBatch(db);
    const delta = tipo === "Aporte" ? valor : -valor;
    batch.update(doc(db, "planos", planoId), { valorAcumulado: increment(delta) });
    const aporteRef = doc(collection(db, "planos", planoId, "aportes"));
    batch.set(aporteRef, { tipo, valor, data, timestamp: serverTimestamp() });
    await batch.commit();
    mostrarToast(tipo === "Aporte" ? "Aporte registrado!" : "Retirada registrada!");
    fecharModalAporte();
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

/* ══════════════ CONFIGURAÇÕES ══════════════ */

document.getElementById("btn-salvar-config").addEventListener("click", async () => {
  const rendaMensal = Number(document.getElementById("cfg-renda").value) || 0;
  const saldoInicial = Number(document.getElementById("cfg-saldo").value) || 0;
  try {
    await setDoc(doc(db, "config", "geral"), { rendaMensal, saldoInicial }, { merge: true });
    mostrarToast("Configurações salvas!");
  } catch (err) {
    mostrarToast("Não foi possível salvar: " + err.message, true);
  }
});

/* ══════════════ LISTENERS EM TEMPO REAL ══════════════ */

function iniciarListeners() {
  onSnapshot(query(collection(db, "lancamentos"), orderBy("nome")), (snap) => {
    STATE.lancamentos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAll();
    lancamentosCarregados = true;
    tentarAbrirAcaoRapidaAutomatica();
  }, (err) => mostrarToast("Erro ao carregar lançamentos: " + err.message, true));

  onSnapshot(query(collection(db, "movimentacoes"), orderBy("data", "desc")), (snap) => {
    STATE.movimentacoes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAll();
  }, (err) => mostrarToast("Erro ao carregar movimentações: " + err.message, true));

  onSnapshot(collection(db, "cartoes"), (snap) => {
    STATE.cartoes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCartoes();
    renderComprasParceladas();
    renderParcelasCartao();
    renderDashboard();
  }, (err) => mostrarToast("Erro ao carregar cartões: " + err.message, true));

  onSnapshot(collection(db, "comprasParceladas"), (snap) => {
    STATE.comprasParceladas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderComprasParceladas();
    renderParcelasCartao();
    renderMovimentacoes();
  }, (err) => mostrarToast("Erro ao carregar compras parceladas: " + err.message, true));

  onSnapshot(collection(db, "recorrentes"), (snap) => {
    STATE.recorrentes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    recorrentesCarregados = true;
    renderRecorrentes();
    tentarAutoLancarRecorrentes();
  }, (err) => mostrarToast("Erro ao carregar recorrentes: " + err.message, true));

  onSnapshot(collection(db, "historico"), (snap) => {
    STATE.historico = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderHistorico();
  }, (err) => mostrarToast("Erro ao carregar histórico: " + err.message, true));

  onSnapshot(query(collection(db, "pessoas"), orderBy("nome")), (snap) => {
    STATE.pessoas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    preencherSelectsPessoa();
  }, (err) => mostrarToast("Erro ao carregar pessoas: " + err.message, true));

  onSnapshot(collection(db, "planos"), (snap) => {
    STATE.planos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderPlanos();
  }, (err) => mostrarToast("Erro ao carregar planos: " + err.message, true));

  onSnapshot(collection(db, "conexoesBancarias"), (snap) => {
    STATE.conexoesBancarias = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderConexoes();
    renderMovimentacoes();
    renderDashboard();
    // Precisa entrar aqui junto com as outras: esta tabela também filtra por
    // movimentacaoVisivel(), e as conexões costumam carregar DEPOIS das
    // movimentações. Sem esta linha, ela renderizava uma vez com
    // "conexoesBancarias" ainda vazio e escondia pra sempre todo pagamento de
    // fatura vindo do Open Finance — 3 dos 12 registros no teste de 05/09.
    renderPagamentosFatura();
    // Sincroniza cada conexão automaticamente uma vez por sessão (assim que
    // o app abre), sem precisar clicar em "Sincronizar agora" — a guarda
    // por Set evita loop, já que a própria sincronização reescreve o
    // documento e dispara este listener de novo.
    STATE.conexoesBancarias.forEach((c) => {
      if (!conexoesAutoSincronizadasNestaSessao.has(c.id)) {
        conexoesAutoSincronizadasNestaSessao.add(c.id);
        sincronizarConexao(c.id);
      }
    });
  }, (err) => mostrarToast("Erro ao carregar conexões bancárias: " + err.message, true));

  onSnapshot(collection(db, "cartoesOpenFinance"), (snap) => {
    STATE.cartoesOpenFinance = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCartoesOpenFinance();
  }, (err) => mostrarToast("Erro ao carregar cartões (Open Finance): " + err.message, true));

  onSnapshot(collection(db, "regrasCategorizacaoOF"), (snap) => {
    STATE.regrasCategorizacaoOF = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }, (err) => mostrarToast("Erro ao carregar regras de categorização: " + err.message, true));

  onSnapshot(collection(db, "feriados"), (snap) => {
    STATE.feriados = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderRecorrentes();
  }, (err) => mostrarToast("Erro ao carregar feriados: " + err.message, true));

  onSnapshot(doc(db, "config", "geral"), (snap) => {
    STATE.config = snap.exists() ? snap.data() : { rendaMensal: 0, saldoInicial: 0 };
    document.getElementById("cfg-renda").value = STATE.config.rendaMensal || 0;
    document.getElementById("cfg-saldo").value = STATE.config.saldoInicial || 0;
    renderDashboard();
  }, (err) => mostrarToast("Erro ao carregar configurações: " + err.message, true));
}

/* ══════════════ INÍCIO ══════════════ */

// "De"/"Até" começam no mês atual (mostra só o mês corrente por padrão) —
// o botão "Ver todo o histórico" limpa os dois de uma vez pra quem quiser
// ver tudo.
document.getElementById("mov-filtro-data-de").value = STATE.filtroMovDataDe;
document.getElementById("mov-filtro-data-ate").value = STATE.filtroMovDataAte;
document.getElementById("dash-filtro-de").value = STATE.filtroDashDe;
document.getElementById("dash-filtro-ate").value = STATE.filtroDashAte;

iniciarBuscaLancamento();
iniciarBuscaCategoria();
iniciarListeners();
