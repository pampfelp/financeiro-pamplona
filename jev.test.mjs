// Testes das funções puras do Jev. Rodar: node jev.test.mjs
import assert from "node:assert/strict";
import { opcoesParaJev, historicoDaChave, montarPedidoJev, lerRespostaJev, decidirJev, LIMIAR_JEV, MAX_OPCOES_JEV } from "./jev.js";

let falhas = 0;
function teste(nome, fn) {
  try { fn(); console.log("ok   " + nome); } catch (e) { falhas++; console.log("FALHA " + nome + "\n     " + e.message); }
}

const lancs = [
  { id: "a", nome: "Lanche na praça", tipo: "Saida", categoria: "Alimentação" },
  { id: "b", nome: "Padaria", tipo: "Saida", categoria: "Alimentação" },
  { id: "c", nome: "Salário", tipo: "Entrada", categoria: "Renda" },
  { id: "d", nome: "Engano", tipo: "Saida", categoria: "Outros" },
  { id: "e", nome: "Importado do banco", tipo: "Saida", categoria: "Open Finance (a revisar)" },
  { id: "f", nome: "Nunca usado", tipo: "Saida", categoria: "X" }
];
const mapa = Object.fromEntries(lancs.map((l) => [l.id, l]));
const movs = [
  { id: "m1", lancamentoId: "a", chaveCategorizador: "desc:PIX JOAO", origem: "Open Finance", revisado: true, valor: 20, data: "2026-10-01" },
  { id: "m2", lancamentoId: "a", chaveCategorizador: "desc:PIX JOAO", origem: "Open Finance", revisado: true, valor: 22, data: "2026-11-01" },
  { id: "m3", lancamentoId: "b", chaveCategorizador: "cnpj:1", origem: "Open Finance", revisado: true, valor: 9, data: "2026-11-02" },
  { id: "m4", lancamentoId: "d", chaveCategorizador: "desc:99FOOD", origem: "Open Finance", revisado: true, valor: 70, data: "2026-11-06" },
  { id: "m5", lancamentoId: "e", chaveCategorizador: "desc:PIX JOAO", origem: "Open Finance", revisado: false, valor: 30, data: "2026-11-09" },
  { id: "m6", lancamentoId: "b", chaveCategorizador: "desc:PIX JOAO", origem: "Open Finance", revisado: true, categorizadoPor: "jev", valor: 5, data: "2026-11-10" },
  { id: "m7", lancamentoId: "c", chaveCategorizador: "desc:SALARIO", origem: "Open Finance", revisado: true, valor: 1000, data: "2026-11-05" }
];

teste("opções: só o mesmo tipo, já usados, sem Engano nem genérico, mais usados primeiro", () => {
  const ops = opcoesParaJev(lancs, "Saida", movs);
  assert.deepEqual(ops.map((o) => o.id), ["a", "b"]);
  assert.equal(ops[0].texto, "Lanche na praça (Alimentação)");
  assert.deepEqual(opcoesParaJev(lancs, "Entrada", movs).map((o) => o.id), ["c"]);
});

teste("opções: corta no limite da API", () => {
  const muitos = Array.from({ length: 300 }, (_, i) => ({ id: "x" + i, nome: "L" + i, tipo: "Saida" }));
  const usos = muitos.map((l) => ({ lancamentoId: l.id }));
  assert.equal(opcoesParaJev(muitos, "Saida", usos).length, MAX_OPCOES_JEV);
});

teste("histórico: só revisado por você, mesma chave, sem genérico, sem Jev, sem a própria", () => {
  const h = historicoDaChave(movs, "desc:PIX JOAO", mapa, "m2");
  assert.deepEqual(h.map((x) => x.lancamentoId), ["a"]);
  assert.equal(h[0].lancamento, "Lanche na praça");
  assert.deepEqual(historicoDaChave(movs, null, mapa), []);
});

teste("pedido: opções + nenhuma, state com histórico e valor absoluto", () => {
  const ops = opcoesParaJev(lancs, "Saida", movs);
  const hist = historicoDaChave(movs, "desc:PIX JOAO", mapa);
  const p = montarPedidoJev({ descricao: "Pix enviado Joao", valor: -21.5, tipo: "Saida", contaTipo: "banco", data: "2026-12-01", hora: "10:00" }, ops, hist);
  assert.deepEqual(Object.keys(p.questions), ["lancamento"]);
  assert.equal(p.questions.lancamento.type, "choice");
  assert.deepEqual(Object.keys(p.questions.lancamento.criteria), ["a", "b", "nenhuma"]);
  assert.equal(p.state.valor, "21.50");
  assert.equal(p.state.conta, "conta bancária");
  assert.match(p.state.historico_mesma_descricao, /Lanche na praça/);
  assert.equal(p.model, undefined);
});

teste("resposta: lê probabilities[choice], cai pra confidence", () => {
  const r1 = lerRespostaJev({ answers: { lancamento: { type: "choice", choice: "a", probabilities: { a: 0.91, b: 0.09 } } } }, ["a", "b"]);
  assert.deepEqual(r1, { lancamentoId: "a", probabilidade: 0.91 });
  const r2 = lerRespostaJev({ answers: { lancamento: { type: "choice", choice: "b", confidence: 0.7 } } }, ["a", "b"]);
  assert.deepEqual(r2, { lancamentoId: "b", probabilidade: 0.7 });
});

teste("resposta: nenhuma, opção desconhecida e lixo viram null", () => {
  assert.equal(lerRespostaJev({ answers: { lancamento: { type: "choice", choice: "nenhuma", confidence: 0.9 } } }, ["a"]).lancamentoId, null);
  assert.equal(lerRespostaJev({ answers: { lancamento: { type: "choice", choice: "zzz", confidence: 0.99 } } }, ["a"]).lancamentoId, null);
  assert.equal(lerRespostaJev(null, ["a"]).lancamentoId, null);
  assert.equal(lerRespostaJev({ answers: {} }, ["a"]).lancamentoId, null);
});

teste("decisão: aplica só acima do limiar e sem histórico ambíguo", () => {
  const unico = [{ lancamentoId: "a" }, { lancamentoId: "a" }];
  const ambiguo = [{ lancamentoId: "a" }, { lancamentoId: "b" }];
  assert.equal(decidirJev({ lancamentoId: "a", probabilidade: LIMIAR_JEV }, unico).aplicar, true);
  assert.equal(decidirJev({ lancamentoId: "a", probabilidade: 0.84 }, unico).aplicar, false);
  assert.equal(decidirJev({ lancamentoId: "a", probabilidade: 0.84 }, unico).sugestao.lancamentoId, "a");
  assert.equal(decidirJev({ lancamentoId: "a", probabilidade: 0.99 }, ambiguo).aplicar, false);
  assert.equal(decidirJev({ lancamentoId: "a", probabilidade: 0.99 }, []).aplicar, true);
  assert.deepEqual(decidirJev({ lancamentoId: null, probabilidade: 0.9 }, []), { aplicar: false, sugestao: null });
});

teste("decisão: ambiguidade antiga fora das 8 mais recentes ainda bloqueia", () => {
  const ms = Array.from({ length: 9 }, (_, i) => ({ id: "r" + i, lancamentoId: "a", chaveCategorizador: "desc:SG", origem: "Open Finance", revisado: true, valor: 100, data: `2026-11-${String(10 + i).padStart(2, "0")}` }));
  ms.push({ id: "velho", lancamentoId: "b", chaveCategorizador: "desc:SG", origem: "Open Finance", revisado: true, valor: 3000, data: "2026-01-05" });
  const h = historicoDaChave(ms, "desc:SG", mapa);
  assert.equal(h.length, 10);
  assert.equal(decidirJev({ lancamentoId: "a", probabilidade: 0.99 }, h).aplicar, false);
  const p = montarPedidoJev({ descricao: "Pix recebido SG", valor: 100, tipo: "Entrada" }, [{ id: "a", texto: "A" }], h);
  assert.equal(p.state.historico_mesma_descricao.split("; ").length, 8);
});

console.log(falhas ? `\n${falhas} falha(s)` : "\ntodos passaram");
process.exit(falhas ? 1 : 0);
