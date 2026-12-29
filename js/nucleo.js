// Regras do app, sem acesso à tela. Valores são sempre inteiros em centavos.
//
// Cartão: { id, nome, dia }, em que dia é o do vencimento da fatura.
// Conta: { id, nome, valor, vencimento, cartao, situacao }; cartao é o id do cartão, ou '' se for solta.
//   situacao: 'aberta' (dinheiro ainda não guardado), 'guardada' (separado para pagar) ou 'paga'.
//   No cartão, o vencimento é sempre o da fatura.
//   parcelada: + { serie, numero, total }
//   fixa (todo mês): + { serie, fixa, dia }; fixa vira false quando a série é encerrada.

export const SITUACOES = ['aberta', 'guardada', 'paga'];
const VALOR_MAXIMO = 100_000_000_000; // R$ 1 bilhão
export const MAXIMO_PARCELAS = 420;

/** Aceita "1.234,56", "1234,5", "1234.56" e "R$ 10". Devolve centavos ou null. */
export function lerValor(texto) {
  let t = String(texto).replace(/R\$|\s/g, '');
  if (t.includes(',')) {
    if (!/^(\d+|\d{1,3}(\.\d{3})+),\d{1,2}$/.test(t)) return null;
    t = t.replaceAll('.', '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replaceAll('.', '');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const centavos = Math.round(Number(t) * 100);
  return valorValido(centavos) ? centavos : null;
}

const valorValido = (v) => Number.isSafeInteger(v) && v > 0 && v <= VALOR_MAXIMO;

const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatar = (centavos) => moeda.format(centavos / 100);
export const paraCampo = (centavos) => (centavos / 100).toFixed(2).replace('.', ',');
export const somar = (contas) => contas.reduce((s, c) => s + c.valor, 0);

export function dataValida(data) {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return false;
  const d = new Date(`${data}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === data;
}

const diaDe = (data) => Number(data.slice(8));

/** Soma meses mantendo o dia; dia 31 vira o último dia nos meses mais curtos. */
export function somarMeses(data, n, dia = diaDe(data)) {
  const [a, m] = data.split('-').map(Number);
  const ultimoDia = new Date(Date.UTC(a, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + n, Math.min(dia, ultimoDia))).toISOString().slice(0, 10);
}

function mesesEntre(de, ate) {
  const [a1, m1] = de.split('-').map(Number);
  const [a2, m2] = ate.split('-').map(Number);
  return (a2 - a1) * 12 + m2 - m1;
}

/** repeticao: 'unica', 'parcelada' (cria da parcela atual até a última) ou 'fixa'. */
export function criarContas(base, repeticao, atual = 1, total = 1, dia = diaDe(base.vencimento)) {
  const nova = (extra) => ({ ...base, situacao: 'aberta', id: crypto.randomUUID(), ...extra });
  if (repeticao === 'unica') return [nova()];
  const serie = crypto.randomUUID();
  if (repeticao === 'fixa') return [nova({ serie, fixa: true, dia })];
  return Array.from({ length: total - atual + 1 }, (_, i) => nova({
    serie, numero: atual + i, total, vencimento: somarMeses(base.vencimento, i, dia),
  }));
}

/** Garante que as contas de todo mês existam até um ano depois do mês pedido. */
export const completarFixas = (contas, mes) => completarAte(contas, somarMeses(`${mes}-01`, 12).slice(0, 7));

function completarAte(contas, limite) {
  const ultimas = new Map();
  for (const c of contas) {
    if (c.fixa && !(ultimas.get(c.serie)?.vencimento >= c.vencimento)) ultimas.set(c.serie, c);
  }
  const novas = [];
  const ids = new Set(contas.map((c) => c.id));
  for (const u of ultimas.values()) {
    const faltam = mesesEntre(u.vencimento, limite);
    for (let i = 1; i <= faltam; i++) {
      const vencimento = somarMeses(u.vencimento, i, u.dia);
      // O id sai da série e do mês, para dois aparelhos criarem a mesma conta, e não uma repetida.
      let id = `${u.serie}:${vencimento.slice(0, 7)}`;
      while (ids.has(id)) id += '+';
      ids.add(id);
      novas.push({ ...u, id, situacao: 'aberta', vencimento });
    }
  }
  return novas.length ? [...contas, ...novas] : contas;
}

const porVencimento = (a, b) => a.vencimento.localeCompare(b.vencimento) || a.nome.localeCompare(b.nome, 'pt-BR');

export const vencimentoDaFatura = (cartao, mes) => somarMeses(`${mes}-01`, 0, cartao.dia);

export const contasDoMes = (contas, mes) => contas.filter((c) => c.vencimento.startsWith(mes)).sort(porVencimento);

/** A situação de um conjunto é a da conta mais atrasada nas etapas. */
const situacaoDeTodas = (contas) => SITUACOES[Math.min(...contas.map((c) => SITUACOES.indexOf(c.situacao)))];

/** Passa as contas para a próxima etapa, sem voltar as que já estão adiante; depois de paga, recomeça. */
export function avancar(contas, ids, situacaoAtual) {
  const proxima = SITUACOES[(SITUACOES.indexOf(situacaoAtual) + 1) % SITUACOES.length];
  return contas.map((c) => (ids.has(c.id) && (situacaoAtual === 'paga' || SITUACOES.indexOf(c.situacao) < SITUACOES.indexOf(proxima))
    ? { ...c, situacao: proxima } : c));
}

/** Junta as contas soltas do mês com a fatura de cada cartão. */
export function resumirMes({ contas, cartoes }, mes) {
  const doMes = contasDoMes(contas, mes);
  const total = somar(doMes);
  const parte = (contas, situacao) => somar(contas.filter((c) => c.situacao === situacao));
  const faturas = cartoes.map((cartao) => {
    const itens = doMes.filter((c) => c.cartao === cartao.id);
    return { cartao, contas: itens, total: somar(itens), aberto: parte(itens, 'aberta'), situacao: situacaoDeTodas(itens), vencimento: vencimentoDaFatura(cartao, mes) };
  }).filter((f) => f.contas.length).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  return { total, aberto: parte(doMes, 'aberta'), guardado: parte(doMes, 'guardada'), pago: parte(doMes, 'paga'), faturas, soltas: doMes.filter((c) => !c.cartao) };
}

const chaveNome = (nome) => nome.trim().toLocaleLowerCase('pt-BR');
export const cartaoRepetido = (cartoes, nome, id) => cartoes.some((c) => c.id !== id && chaveNome(c.nome) === chaveNome(nome));

/** Se o dia da fatura mudar, as contas em aberto do cartão mudam junto. */
export function mudarDiaDoCartao(contas, { id, dia }) {
  return contas.map((c) => (c.cartao !== id || c.situacao === 'paga' ? c : { ...c, vencimento: somarMeses(c.vencimento, 0, dia), ...(c.dia && { dia }) }));
}

export const atrasadasAntes = (contas, mes, hoje) => contas
  .filter((c) => c.situacao !== 'paga' && c.vencimento < hoje && c.vencimento.slice(0, 7) < mes).sort(porVencimento);

/** alcance: 'esta', 'proximas' (esta e as seguintes) ou 'todas' as contas da mesma série. */
function noAlcance(alvo, alcance) {
  if (alcance === 'esta' || !alvo.serie) return (c) => c.id === alvo.id;
  return (c) => c.serie === alvo.serie && (alcance === 'todas' || c.vencimento >= alvo.vencimento);
}

/** diaDoCartao: dia da fatura, quando a conta fica em um cartão. */
export function editarConta(contas, alvo, base, alcance, diaDoCartao) {
  if (alcance === 'esta') return contas.map((c) => (c.id === alvo.id ? { ...c, ...base } : c));
  const meses = mesesEntre(alvo.vencimento, base.vencimento);
  const mudouData = Boolean(diaDoCartao) || base.vencimento !== alvo.vencimento;
  const dia = diaDoCartao ?? diaDe(base.vencimento);
  const pega = noAlcance(alvo, alcance);
  return contas.map((c) => {
    if (!pega(c)) return c;
    if (!mudouData) return { ...c, ...base, vencimento: c.vencimento };
    return { ...c, ...base, vencimento: somarMeses(c.vencimento, meses, dia), ...(c.dia && { dia }) };
  });
}

export function excluirConta(contas, alvo, alcance) {
  const pega = noAlcance(alvo, alcance);
  if (alcance === 'esta') return contas.filter((c) => !pega(c));
  return contas.filter((c) => !pega(c)).map((c) => (c.fixa && c.serie === alvo.serie ? { ...c, fixa: false } : c));
}

// ---------- Junção de dois aparelhos ----------

const mesmoItem = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => a[k] === b[k]);
const porId = (lista) => new Map(lista.map((i) => [i.id, i]));

function mesmaLista(a, b) {
  const outros = porId(b);
  return a.length === b.length && a.every((i) => outros.has(i.id) && mesmoItem(i, outros.get(i.id)));
}

export const mesmosDados = (a, b) => mesmaLista(a.cartoes, b.cartoes) && mesmaLista(a.contas, b.contas);

/** Compara os dois lados com a base e fica com o que mudou em cada um. Entre apagar e alterar, vale alterar. */
function juntarListas(base, local, remoto) {
  const [b, l, r] = [base, local, remoto].map(porId);
  return [...new Set([...r.keys(), ...l.keys()])].flatMap((id) => {
    const [antes, aqui, la] = [b.get(id), l.get(id), r.get(id)];
    if (!aqui || !la) return antes && mesmoItem(antes, aqui ?? la) ? [] : [aqui ?? la];
    if (!antes) return [la];
    const junto = { ...la };
    for (const k of Object.keys(aqui)) if (aqui[k] !== antes[k]) junto[k] = aqui[k];
    return [junto];
  });
}

/** Junta os dados deste aparelho com os do GitHub. base: os últimos dados iguais nos dois, ou null. */
export function juntar(base, local, remoto) {
  if (base && mesmosDados(base, local)) return remoto;
  if (base && mesmosDados(base, remoto)) return local;
  const lados = [base ?? { cartoes: [], contas: [] }, local, remoto];

  // Leva as contas fixas dos três até o mesmo mês: assim, o que só foi criado sozinho não parece mudança.
  const limite = lados.flatMap((d) => d.contas).filter((c) => c.fixa).reduce((m, c) => (c.vencimento.slice(0, 7) > m ? c.vencimento.slice(0, 7) : m), '0000-00');
  const [b, l, r] = lados.map((d) => completarAte(d.contas, limite));
  const ativas = (contas) => new Set(contas.filter((c) => c.fixa).map((c) => c.serie));
  const [antes, aqui, la] = [b, l, r].map(ativas);
  const encerrada = (serie) => antes.has(serie) && !(aqui.has(serie) && la.has(serie));

  // O mesmo cartão cadastrado nos dois aparelhos vira um só.
  const cartoes = [];
  const trocas = new Map();
  for (const c of juntarListas(...lados.map((d) => d.cartoes))) {
    const igual = cartoes.find((x) => chaveNome(x.nome) === chaveNome(c.nome));
    if (!igual) cartoes.push(c);
    trocas.set(c.id, (igual ?? c).id);
  }
  // Conta de cartão excluído vira solta, como ao excluir o cartão.
  const contas = juntarListas(b, l, r).map((c) => ({ ...c, cartao: trocas.get(c.cartao) ?? '', ...(c.fixa && encerrada(c.serie) && { fixa: false }) }));
  return { versao: 4, cartoes, contas: cartoes.reduce(mudarDiaDoCartao, contas) };
}

/** Versão 1: só as despesas viram contas; as com data passada entram como pagas. */
function converterV1(d, hoje) {
  if (!Array.isArray(d.lancamentos)) return null;
  return {
    versao: 2,
    contas: d.lancamentos.filter((l) => l?.tipo === 'despesa').map((l) => {
      const conta = { id: l.id, nome: l.descricao || l.categoria, valor: l.valor, vencimento: l.data, cartao: '', paga: l.data < hoje };
      const [numero, total] = String(l.parcela ?? '').split('/').map(Number);
      return l.serie && total ? { ...conta, serie: l.serie, numero, total } : conta;
    }),
  };
}

/** Versão 2: o cartão era só um nome escrito na conta. O dia da fatura passa a ser o mais usado nele. */
function converterV2(d) {
  if (!Array.isArray(d.contas)) return null;
  const cartoes = [];
  for (const nome of new Set(d.contas.map((c) => c?.cartao).filter((n) => typeof n === 'string' && n))) {
    const vezes = {};
    for (const c of d.contas) if (c?.cartao === nome && dataValida(c.vencimento)) vezes[diaDe(c.vencimento)] = (vezes[diaDe(c.vencimento)] ?? 0) + 1;
    const dia = Number(Object.entries(vezes).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1);
    cartoes.push({ id: crypto.randomUUID(), nome, dia });
  }
  const contas = d.contas.map((c) => {
    const cartao = cartoes.find((x) => x.nome === c?.cartao);
    if (!cartao || !dataValida(c.vencimento)) return c;
    return { ...c, cartao: cartao.id, vencimento: somarMeses(c.vencimento, 0, cartao.dia), ...(c.dia && { dia: cartao.dia }) };
  });
  return { versao: 3, cartoes, contas };
}

/** Versão 3: a conta só podia estar paga ou não. */
function converterV3(d) {
  if (!Array.isArray(d.contas)) return null;
  return { ...d, versao: 4, contas: d.contas.map((c) => (typeof c?.paga === 'boolean' ? { ...c, situacao: c.paga ? 'paga' : 'aberta' } : c)) };
}

const diaValido = (dia) => Number.isInteger(dia) && dia >= 1 && dia <= 31;

/** Confere e limpa dados vindos do armazenamento ou de um backup. Lança erro se forem inválidos. */
export function validarDados(entrada, hoje) {
  let d = entrada;
  if (d?.versao === 1) d = converterV1(d, hoje);
  if (d?.versao === 2) d = converterV2(d);
  if (d?.versao === 3) d = converterV3(d);
  if (d?.versao !== 4 || !Array.isArray(d.contas) || !Array.isArray(d.cartoes)) throw new Error('Este arquivo não é um backup do Minhas Finanças.');
  const idsCartoes = new Set();
  const cartoes = d.cartoes.map((c, i) => {
    if (!c || typeof c.id !== 'string' || !c.id || idsCartoes.has(c.id) || typeof c.nome !== 'string' || !c.nome || !diaValido(c.dia)) {
      throw new Error(`O cartão ${i + 1} do arquivo é inválido.`);
    }
    idsCartoes.add(c.id);
    return { id: c.id, nome: c.nome, dia: c.dia };
  });
  const ids = new Set();
  const contas = d.contas.map((c, i) => {
    const ok = c && typeof c.id === 'string' && !ids.has(c.id) && typeof c.nome === 'string' && c.nome
      && valorValido(c.valor) && dataValida(c.vencimento) && (c.cartao === '' || idsCartoes.has(c.cartao)) && SITUACOES.includes(c.situacao);
    if (!ok) throw new Error(`A conta ${i + 1} do arquivo é inválida.`);
    ids.add(c.id);
    const limpa = { id: c.id, nome: c.nome, valor: c.valor, vencimento: c.vencimento, cartao: c.cartao, situacao: c.situacao };
    if (typeof c.serie !== 'string') return limpa;
    if (Number.isInteger(c.numero) && Number.isInteger(c.total) && c.numero >= 1 && c.numero <= c.total) {
      return { ...limpa, serie: c.serie, numero: c.numero, total: c.total };
    }
    if (typeof c.fixa === 'boolean' && diaValido(c.dia)) {
      return { ...limpa, serie: c.serie, fixa: c.fixa, dia: c.dia };
    }
    return limpa;
  });
  return { versao: 4, cartoes, contas };
}
