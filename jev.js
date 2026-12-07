// Jev (TypeSafe AI): segunda tentativa de categorizar uma transação do Open
// Finance quando nenhuma regra aprendida (regrasCategorizacaoOF) se aplica.
// Decidido em 2026-12-07: a escolha do Jev tira a transação de "a revisar"
// sozinha quando a probabilidade passa do limiar; abaixo disso, fica a
// revisar com a sugestão já marcada no modal. A escolha do Jev NUNCA vira
// regra: regra só nasce quando você corrige/categoriza no modal.
//
// Só funções puras aqui (sem Firestore, sem fetch), pra rodar no navegador
// e no Node (jev.test.mjs). A chamada de verdade passa pelo Code.gs
// (ação "classificarJev"), que guarda a chave da TypeSafe.

export const LIMIAR_JEV = 0.85;
// A API aceita até 255 opções por pergunta; uma é sempre "nenhuma".
export const MAX_OPCOES_JEV = 254;
export const OPCAO_NENHUMA = "nenhuma";
const NOME_GENERICO = "Importado do banco";
const MAX_HISTORICO = 8;

function normalizar(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

// "Engano" fica fora de propósito: é decisão caso a caso (ex.: cobrança em
// dobro do 99Food, 2026-11-28) e nunca deve ser aplicada por padrão.
function ehOpcaoProibida(lanc) {
  const nome = normalizar(lanc.nome);
  return lanc.nome === NOME_GENERICO || nome === "engano" || nome.startsWith("engano ");
}

// Opções = lançamentos do mesmo tipo (Entrada/Saida) que já foram usados em
// alguma movimentação, mais usados primeiro (o corte de 254 descarta os
// raros). Devolve [{id, texto}].
export function opcoesParaJev(lancamentos, tipo, movimentacoes) {
  const usos = new Map();
  for (const m of movimentacoes) {
    if (m.lancamentoId) usos.set(m.lancamentoId, (usos.get(m.lancamentoId) || 0) + 1);
  }
  return lancamentos
    .filter((l) => l.tipo === tipo && usos.has(l.id) && !ehOpcaoProibida(l))
    .sort((a, b) => usos.get(b.id) - usos.get(a.id))
    .slice(0, MAX_OPCOES_JEV)
    .map((l) => ({ id: l.id, texto: l.categoria ? `${l.nome} (${l.categoria})` : String(l.nome) }));
}

// Últimas classificações SUAS com a mesma chave (CNPJ ou descrição): só
// movimentação do banco já revisada, fora o genérico e o que o próprio Jev
// escolheu (senão ele passa a confirmar a si mesmo). "ignorarId" serve pro
// backtest não entregar a resposta dentro da pergunta. Devolve TUDO, do mais
// recente pro mais antigo: decidirJev precisa ver toda a ambiguidade (um
// "Salário" antigo no meio de vários "Retirada"); só o pedido corta em 8.
export function historicoDaChave(movimentacoes, chave, mapaLanc, ignorarId) {
  if (!chave) return [];
  return movimentacoes
    .filter((m) => m.id !== ignorarId && m.chaveCategorizador === chave && m.origem === "Open Finance"
      && m.revisado === true && m.categorizadoPor !== "jev" && m.lancamentoId
      && mapaLanc[m.lancamentoId] && mapaLanc[m.lancamentoId].nome !== NOME_GENERICO)
    .sort((a, b) => String(b.dataTransacaoReal || b.data || "").localeCompare(String(a.dataTransacaoReal || a.data || "")))
    .map((m) => ({ lancamentoId: m.lancamentoId, lancamento: mapaLanc[m.lancamentoId].nome, valor: Number(m.valor) || 0, data: m.dataTransacaoReal || m.data }));
}

// Pedido para POST /v1/systemone (sem "model": o Code.gs fixa jev-latest).
// "t" = {descricao, valor, tipo, contaTipo, data, hora, estabelecimento, categoriaBanco}.
export function montarPedidoJev(t, opcoes, historico) {
  const criteria = {};
  opcoes.forEach((o) => { criteria[o.id] = o.texto; });
  criteria[OPCAO_NENHUMA] = "Nenhuma das anteriores, ou a descrição não diz o bastante (por exemplo, só o nome de uma pessoa sem histórico)";
  const state = {
    descricao: String(t.descricao || "").trim().slice(0, 200),
    valor: Math.abs(Number(t.valor) || 0).toFixed(2),
    tipo: t.tipo === "Entrada" ? "entrada de dinheiro" : "saída de dinheiro",
    conta: t.contaTipo === "cartao" ? "cartão de crédito" : "conta bancária"
  };
  if (t.data) state.data = t.data + (t.hora ? " " + t.hora : "");
  if (t.estabelecimento) state.estabelecimento = String(t.estabelecimento).slice(0, 120);
  if (t.categoriaBanco) state.categoria_do_banco = String(t.categoriaBanco).slice(0, 80);
  if (historico.length) {
    state.historico_mesma_descricao = historico.slice(0, MAX_HISTORICO).map((h) => `${h.data}: R$ ${h.valor.toFixed(2)} -> ${h.lancamento}`).join("; ");
  }
  return {
    state,
    questions: {
      lancamento: {
        type: "choice",
        instructions: "Finanças pessoais de uma família no Brasil. Qual lançamento descreve esta transação bancária? "
          + "Use o histórico da mesma descrição quando houver: um Pix para a mesma pessoa pode ter motivos diferentes conforme o valor. "
          + "Se não der para saber, responda nenhuma.",
        criteria
      }
    }
  };
}

// Resposta da API -> {lancamentoId, probabilidade}. lancamentoId null =
// "nenhuma", resposta fora das opções enviadas, ou formato inesperado.
export function lerRespostaJev(resp, idsValidos) {
  const a = resp && resp.answers && resp.answers.lancamento;
  if (!a || a.type !== "choice" || typeof a.choice !== "string") return { lancamentoId: null, probabilidade: 0 };
  const p = a.probabilities && typeof a.probabilities[a.choice] === "number" ? a.probabilities[a.choice] : a.confidence;
  const probabilidade = typeof p === "number" ? p : 0;
  if (a.choice === OPCAO_NENHUMA || !idsValidos.includes(a.choice)) return { lancamentoId: null, probabilidade };
  return { lancamentoId: a.choice, probabilidade };
}

// Aplica sozinho só com probabilidade >= limiar E histórico sem ambiguidade:
// se você já classificou a mesma descrição como 2+ lançamentos diferentes
// (ex.: Pix pra mesma pessoa por motivos diferentes), vira só sugestão — o
// mesmo cuidado de encontrarRegraAplicavel() com regra curinga.
export function decidirJev(leitura, historico) {
  if (!leitura || !leitura.lancamentoId) return { aplicar: false, sugestao: null };
  const sugestao = { lancamentoId: leitura.lancamentoId, probabilidade: Math.round(leitura.probabilidade * 1000) / 1000 };
  const distintos = new Set(historico.map((h) => h.lancamentoId)).size;
  const aplicar = leitura.probabilidade >= LIMIAR_JEV && distintos < 2;
  return { aplicar, sugestao };
}
