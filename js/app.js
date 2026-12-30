import {
  MAXIMO_PARCELAS, atrasadasAntes, avancar, cartaoRepetido, completarFixas, contasDoMes, criarContas, dataValida, editarConta, excluirConta,
  formatar, lerValor, mudarDiaDoCartao, paraCampo, repartir, repetirConta, resumirMes, somar, somarDias, somarMeses, totaisPorMes, ultimasParcelas, validarDados, vencimentoDaFatura,
} from './nucleo.js';

const CHAVE = 'minhas-financas';
const LEMBRETE = 'minhas-financas-backup'; // { ultimo, proximo }: dia do último backup (ou null) e dia do próximo lembrete
const $ = (id) => document.getElementById(id);
const form = $('formulario');
const campos = form.elements;

const hoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

let mes = hoje().slice(0, 7);
let editando = null;
let editandoCartao = null;
let dados = carregar();
let lembrete = lerLembrete();

// ---------- Armazenamento ----------

function carregar() {
  const bruto = localStorage.getItem(CHAVE);
  if (bruto === null) return { versao: 4, cartoes: [], contas: [] };
  try {
    const lido = JSON.parse(bruto);
    const validos = validarDados(lido, hoje());
    // Guarda o original antes de converter dados de uma versão antiga.
    if (lido.versao !== validos.versao) localStorage.setItem(`${CHAVE}-v${lido.versao}`, bruto);
    return validos;
  } catch {
    // Guarda o conteúdo ilegível antes que um novo salvamento o substitua.
    localStorage.setItem(`${CHAVE}-ilegivel-${Date.now()}`, bruto);
    setTimeout(() => avisar('Os dados salvos estavam ilegíveis. Uma cópia foi guardada; restaure um backup.'));
    return { versao: 4, cartoes: [], contas: [] };
  }
}

function salvar(contas, cartoes = dados.cartoes) {
  const novos = { versao: 4, cartoes, contas: completarFixas(contas, mes, hoje().slice(0, 7)) };
  try {
    localStorage.setItem(CHAVE, JSON.stringify(novos));
  } catch {
    avisar('Não foi possível salvar: o armazenamento do navegador está cheio ou bloqueado.');
    return false;
  }
  dados = novos;
  desenhar();
  return true;
}

function lerLembrete() {
  try {
    const { ultimo, proximo } = JSON.parse(localStorage.getItem(LEMBRETE));
    return dataValida(proximo) ? { ultimo: dataValida(ultimo) ? ultimo : null, proximo } : null;
  } catch {
    return null;
  }
}

function lembrarEm(dias, ultimo = lembrete?.ultimo ?? null) {
  lembrete = { ultimo, proximo: somarDias(hoje(), dias) };
  try {
    localStorage.setItem(LEMBRETE, JSON.stringify(lembrete));
  } catch { /* Sem espaço, o lembrete só volta antes da hora. */ }
}

// ---------- Tela ----------

function el(tag, props = {}, ...filhos) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...filhos);
  return e;
}

function icone(nome) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const uso = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  uso.setAttribute('href', `#i-${nome}`);
  svg.setAttribute('class', 'icone');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(uso);
  return svg;
}

let relogioAviso;
function avisar(texto, desfazer) {
  $('aviso').replaceChildren(el('span', { textContent: texto }));
  if (desfazer) {
    const botao = el('button', { type: 'button', textContent: 'Desfazer' });
    botao.addEventListener('click', () => { $('aviso').hidden = true; desfazer(); });
    $('aviso').append(botao);
  }
  $('aviso').hidden = false;
  clearTimeout(relogioAviso);
  relogioAviso = setTimeout(() => { $('aviso').hidden = true; }, 5000);
}

// Com uma janela aberta, a página de trás fica presa no lugar: no iPhone, só esconder a rolagem não basta.
let rolagemPresa = null;

function abrirJanela(janela) {
  if (rolagemPresa === null) {
    rolagemPresa = window.scrollY;
    document.body.style.top = `${-rolagemPresa}px`;
    document.body.classList.add('presa');
  }
  janela.classList.remove('saindo');
  janela.showModal();
}

// O evento close não sobe pela página; por isso é ouvido na descida.
document.addEventListener('close', (e) => {
  e.target.classList.add('saindo');
  if (rolagemPresa === null || document.querySelector('dialog[open]')) return;
  document.body.classList.remove('presa');
  document.body.style.top = '';
  window.scrollTo(0, rolagemPresa);
  rolagemPresa = null;
}, true);

function confirmar(texto, acao) {
  return new Promise((responder) => {
    const sim = el('button', { type: 'button', className: 'botao', textContent: acao });
    const nao = el('button', { type: 'button', className: 'botao leve', textContent: 'Cancelar' });
    const janela = el('dialog', { ariaLabel: texto }, el('p', { className: 'pergunta', textContent: texto }), el('div', { className: 'pe' }, sim, nao));
    let resposta = false;
    sim.addEventListener('click', () => { resposta = true; janela.close(); });
    nao.addEventListener('click', () => janela.close());
    janela.addEventListener('close', () => { setTimeout(() => janela.remove(), 1000); responder(resposta); });
    document.body.append(janela);
    abrirJanela(janela);
  });
}

// ---------- Movimento ----------

// Aumente para deixar todos os movimentos mais lentos. Os dos painéis e botões ficam no CSS.
const RITMO = 2.4;
const CURVA = 'cubic-bezier(.2, .8, .2, 1)';
const parado = matchMedia('(prefers-reduced-motion: reduce)');

function animar(e, quadros, { duration = 320, delay = 0 } = {}) {
  if (!parado.matches) e?.animate(quadros, { duration: duration * RITMO, delay: delay * RITMO, easing: CURVA, fill: 'backwards' });
}

const posicoes = () => new Map([...document.querySelectorAll('[data-chave]')].filter((e) => e.offsetParent)
  .map((e) => [e.dataset.chave, e.getBoundingClientRect().top]));

/** Faz a mudança e leva cada linha e bloco do lugar antigo para o novo, depois de um instante para o toque ser visto. */
function comMovimento(mudar) {
  const antes = posicoes();
  if (!mudar()) return false;
  const depois = posicoes();
  const quanto = (e) => (e && antes.has(e.dataset.chave) ? antes.get(e.dataset.chave) - depois.get(e.dataset.chave) : 0);
  for (const e of document.querySelectorAll('[data-chave]')) {
    if (!depois.has(e.dataset.chave)) continue;
    // A linha já anda junto com o bloco em que está; desconta esse trecho.
    const y = quanto(e) - quanto(e.parentElement.closest('[data-chave]'));
    if (!antes.has(e.dataset.chave)) animar(e, { opacity: [0, 1] }, { delay: 140 });
    else if (Math.abs(y) > 1) animar(e, { transform: [`translateY(${y}px)`, 'none'], zIndex: [1, 1], background: ['var(--papel)', 'var(--papel)'], borderRadius: ['1.75rem', '1.75rem'] }, { delay: 180, duration: 380 });
  }
  return true;
}

/** Entrada dos painéis de uma tela, um logo depois do outro. Ao trocar só o mês, as barras dos meses ficam no lugar. */
function entrar({ x = 0, y = 0, soMes = false }) {
  const paineis = document.querySelectorAll('main > section:not([hidden]) :is(.painel, .cartao, .vazio, .alerta-atraso, .lembrete, section)');
  [...paineis].filter((e) => e.offsetParent && !(soMes && e.matches('.meses'))).slice(0, 6).forEach((e, i) => animar(e, { opacity: [0, 1], transform: [`translate(${x}px, ${y}px)`, 'none'] }, { delay: i * 45 }));
  document.querySelectorAll('main > section:not([hidden]) .rosca circle').forEach((e, i) => animar(e, { strokeDasharray: ['0 100', e.getAttribute('stroke-dasharray')] }, { duration: 600, delay: 120 + i * 90 }));
  if (!soMes) document.querySelectorAll('main > section:not([hidden]) .barras i').forEach((e, i) => animar(e, { transform: ['scaleY(0)', 'none'] }, { duration: 400, delay: 60 + i * 10 }));
}

/** Troca um valor contando até ele. */
function contar(id, valor) {
  const e = $(id);
  const de = e.valor;
  e.valor = valor;
  cancelAnimationFrame(e.quadro);
  if (de === undefined || de === valor || parado.matches || document.hidden || !e.offsetParent) {
    e.textContent = formatar(valor);
    return;
  }
  const inicio = performance.now();
  const passo = (agora) => {
    const t = Math.min(1, Math.max(0, (agora - inicio) / (450 * RITMO)));
    e.textContent = formatar(Math.round(de + (valor - de) * (1 - (1 - t) ** 3)));
    if (t < 1) e.quadro = requestAnimationFrame(passo);
  };
  e.quadro = requestAnimationFrame(passo);
}

// ---------- Desenho ----------

const diaMes = (data) => data.slice(5).split('-').reverse().join('/');
const nomeMes = (data, month) => new Date(`${data.slice(0, 7)}-01T12:00:00`).toLocaleDateString('pt-BR', { month, year: 'numeric' });
const mesCurto = (data) => `${nomeMes(data, 'short').slice(0, 3)}/${data.slice(2, 4)}`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

const TITULOS = { contas: 'Contas', resumo: 'Resumo', cartoes: 'Cartões', cartao: 'Fatura', backup: 'Backup' };
let abaAnterior = 'cartoes';

/** Cartão da tela de fatura, cujo endereço é #cartao-<id>. */
const cartaoAberto = () => dados.cartoes.find((c) => location.hash === `#cartao-${c.id}`);

function telaAtual() {
  const pedida = location.hash.slice(1);
  if (pedida.startsWith('cartao')) return cartaoAberto() ? 'cartao' : 'cartoes';
  return Object.hasOwn(TITULOS, pedida) ? pedida : 'contas';
}

function desenhar() {
  const tela = telaAtual();
  for (const t of Object.keys(TITULOS)) $(`tela-${t}`).hidden = t !== tela;
  for (const a of document.querySelectorAll('.barra a')) {
    if (a.hash === `#${tela === 'cartao' ? 'cartoes' : tela}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  $('titulo').textContent = TITULOS[tela];
  $('voltar').hidden = tela !== 'cartao';
  if (tela !== 'cartao') abaAnterior = tela;
  $('voltar').hash = abaAnterior;
  $('seletor-mes').hidden = tela === 'cartoes' || tela === 'backup';
  $('novo').ariaLabel = tela === 'cartoes' ? 'Novo cartão' : 'Nova conta';
  $('mes-titulo').textContent = nomeMes(mes, 'short').replace('. de', '');
  $('mes-titulo').ariaLabel = nomeMes(mes, 'long');

  const resumo = resumirMes(dados, mes);
  contar('num-falta', resumo.aberto + resumo.guardado);
  for (const parte of ['pago', 'guardado', 'aberto']) {
    contar(`num-${parte}`, resumo[parte]);
  }
  $('selo').hidden = !resumo.total || resumo.aberto > 0;
  $('selo').textContent = resumo.guardado ? 'Tudo guardado' : 'Tudo pago';
  desenharTracos(resumo);
  desenharContas();
  desenharResumo(resumo);
  desenharCartoes(resumo);
  desenharCartaoAberto(resumo);
}

/** Fileira de traços dividida entre pago, guardado e a guardar. */
function desenharTracos({ pago, guardado, aberto }) {
  const QUANTOS = 30;
  const [pagos, guardados] = repartir([pago, guardado, aberto], QUANTOS, 1);
  // Os traços são criados uma vez só, para a cor mudar aos poucos.
  while ($('tracos').childElementCount < QUANTOS) {
    const traco = el('i');
    traco.style.transitionDelay = `${$('tracos').childElementCount * 24}ms`;
    $('tracos').append(traco);
  }
  [...$('tracos').children].forEach((traco, i) => {
    traco.className = i < pagos ? 'pago' : i < pagos + guardados ? 'guardado' : '';
  });
}

const cartaoDe = (id) => dados.cartoes.find((c) => c.id === id);

// Cores que lembram o cartão de verdade; os outros recebem uma da lista. Todas com contraste para texto branco.
const CORES_CONHECIDAS = [[/nubank|^nu$/i, '#8226c9'], [/ita[uú]/i, '#c84e00'], [/inter/i, '#cf4a00'], [/santander|bradesco/i, '#b3121d'],
  [/c6|black/i, '#2b2b2e'], [/caixa|mercado|azul/i, '#0b5fa5'], [/brasil|^bb$/i, '#1f4e9c'], [/picpay|sicredi|next/i, '#0f7a45']];
const CORES = ['#1d5c8f', '#0f6b5c', '#8a3b62', '#5b4b9a', '#7a5316', '#3d5a40'];
const corDoCartao = (cartao) => CORES_CONHECIDAS.find(([nome]) => nome.test(cartao.nome))?.[1] ?? CORES[dados.cartoes.indexOf(cartao) % CORES.length];

function comCor(e, cartao) {
  e.style.setProperty('--cor', corDoCartao(cartao));
  return e;
}

/** Identifica o elemento entre um desenho e outro, para ele poder se mover. */
function comChave(e, chave) {
  e.dataset.chave = chave;
  return e;
}

const vazio = (nome, titulo, texto) => el('div', { className: 'vazio' }, icone(nome), el('strong', { textContent: titulo }), el('span', { textContent: texto }));

const bloco = (titulo, valor, itens) => comChave(el('section', {},
  el('div', { className: 'grupo' }, el('h3', { textContent: titulo }), el('span', { textContent: formatar(valor) })),
  el('ul', { className: 'lista' }, ...itens)), `bloco-${titulo}`);

function desenharLembrete() {
  // Quem nunca fez backup é lembrado alguns dias depois das primeiras contas.
  if (!lembrete && dados.contas.length) lembrarEm(3);
  $('lembrete').hidden = !dados.contas.length || hoje() < lembrete.proximo;
  const ultimo = lembrete?.ultimo?.split('-').reverse().join('/');
  $('texto-lembrete').textContent = ultimo ? `Último em ${ultimo}` : 'Suas contas estão só neste aparelho';
  $('ultimo-backup').textContent = ultimo ? `Último backup: ${ultimo}` : '';
}

function desenharContas() {
  desenharLembrete();
  const atrasadas = atrasadasAntes(dados.contas, mes, hoje());
  $('atrasadas').hidden = !atrasadas.length;
  if (atrasadas.length) {
    $('texto-atrasadas').textContent = `${plural(atrasadas.length, 'conta atrasada', 'contas atrasadas')} de meses anteriores: ${formatar(somar(atrasadas))}`;
    $('atrasadas').onclick = () => irPara(atrasadas[0].vencimento.slice(0, 7));
  }
  const contas = contasDoMes(dados.contas, mes);
  $('lista-contas').replaceChildren();
  if (!contas.length) $('lista-contas').append(vazio('contas', 'Nenhuma conta neste mês', 'Toque no + para anotar a primeira.'));
  for (const [situacao, titulo] of [['aberta', 'A guardar'], ['guardada', 'Guardadas'], ['paga', 'Pagas']]) {
    const lista = contas.filter((c) => c.situacao === situacao);
    if (lista.length) $('lista-contas').append(bloco(titulo, somar(lista), lista.map((c) => desenharConta(c, 'lista'))));
  }
}

const COR_SOLTAS = '#2f7bf6';

/** Rosca com a parte de cada cartão e das contas soltas no total do mês. */
function desenharRosca(total, partes) {
  const svgEl = (tag, atributos) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(atributos)) e.setAttribute(k, v);
    return e;
  };
  const svg = svgEl('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
  const folga = partes.length > 1 ? 1.2 : 0;
  let inicio = 0;
  for (const { cor, valor } of partes) {
    const fatia = (valor / total) * 100;
    svg.append(svgEl('circle', { cx: 50, cy: 50, r: 42, fill: 'none', stroke: cor, 'stroke-width': 14, pathLength: 100,
      'stroke-dasharray': `${Math.max(fatia - folga, 0.4)} 100`, 'stroke-dashoffset': -inicio, transform: 'rotate(-90 50 50)' }));
    inicio += fatia;
  }
  const porcentagens = repartir(partes.map((p) => p.valor), 100);
  const legenda = el('ul', {}, ...partes.map(({ nome, cor }, i) => {
    const ponto = el('i', { className: 'ponto' });
    ponto.style.setProperty('--cor', cor);
    return el('li', {}, ponto, el('span', { textContent: nome }), el('b', { textContent: `${porcentagens[i]}%` }));
  }));
  return el('div', { className: 'painel' }, el('div', { className: 'rotulo' }, el('p', { textContent: 'Total do mês' })),
    el('strong', { className: 'quantia-grande', textContent: formatar(total) }), el('div', { className: 'rosca' }, svg, legenda));
}

/** Barras com o total de cada mês. As barras são reaproveitadas, para a altura e a cor mudarem aos poucos. */
function desenharMeses(id, contas, dono = '') {
  const painel = $(id);
  const meses = totaisPorMes(contas, mes, hoje().slice(0, 7));
  painel.hidden = !meses.length;
  if (!meses.length) return;
  const barras = painel.querySelector('.barras');
  const chave = `${dono} ${meses[0].mes} ${meses.length}`;
  const novas = painel.dataset.meses !== chave;
  if (novas) {
    painel.dataset.meses = chave;
    barras.replaceChildren(...meses.map((m) => {
      const botao = el('button', { type: 'button' }, el('b'), el('i'), el('span', { textContent: mesCurto(m.mes) }));
      botao.addEventListener('click', () => irPara(m.mes));
      return botao;
    }));
  }
  const maximo = Math.max(...meses.map((m) => m.total), 1);
  meses.forEach((m, i) => {
    const botao = barras.children[i];
    const atual = m.mes === mes;
    const [valor, barra] = botao.children;
    valor.textContent = formatar(m.total);
    barra.style.height = `${(m.total / maximo) * 4.75}rem`;
    botao.className = atual ? 'atual' : m.pago ? 'pago' : '';
    botao.ariaLabel = `${nomeMes(m.mes, 'long')}: ${formatar(m.total)}${m.pago ? ', tudo pago' : ''}`;
    if (atual) botao.setAttribute('aria-current', 'date');
    else botao.removeAttribute('aria-current');
  });

  const finais = ultimasParcelas(contas, mes);
  const nomes = finais.contas.map((c) => c.nome);
  const quais = nomes.length > 2 ? `${nomes.slice(0, 2).join(', ')} e mais ${nomes.length - 2}` : nomes.join(' e ');
  painel.querySelector('p').textContent = !nomes.length ? ''
    : `${quais} ${nomes.length > 1 ? 'acabam' : 'acaba'} em ${mesCurto(finais.mes)}: menos ${formatar(somar(finais.contas))} por mês.`;

  // Deixa o mês aberto no meio; escondido, o painel não tem tamanho nem guarda a posição.
  if (!painel.offsetParent) painel.centrado = '';
  else if (novas || painel.centrado !== mes) {
    const atual = barras.querySelector('.atual');
    barras.scrollTo({ left: atual.offsetLeft - (barras.clientWidth - atual.offsetWidth) / 2, behavior: !novas && painel.centrado && !parado.matches ? 'smooth' : 'auto' });
    painel.centrado = mes;
  }
}

function desenharResumo({ total, faturas, soltas }) {
  desenharMeses('meses-resumo', dados.contas);
  $('lista-resumo').replaceChildren();
  if (total) {
    const partes = faturas.map((f) => ({ nome: f.cartao.nome, cor: corDoCartao(f.cartao), valor: f.total }));
    if (soltas.length) partes.push({ nome: 'Contas', cor: COR_SOLTAS, valor: somar(soltas) });
    $('lista-resumo').append(desenharRosca(total, partes));
  }
  if (faturas.length) $('lista-resumo').append(bloco('Cartões', faturas.reduce((s, f) => s + f.total, 0), faturas.map(desenharFatura)));
  if (soltas.length) $('lista-resumo').append(bloco('Contas', somar(soltas), soltas.map((c) => desenharConta(c, 'resumo'))));
  if (!total) $('lista-resumo').append(vazio('resumo', 'Nada para somar ainda', 'As faturas dos cartões e as contas do mês aparecem aqui.'));
}

function prazo(vencimento, situacao) {
  const passou = vencimento < hoje();
  if (situacao === 'paga') return `Paga · ${passou ? 'venceu' : 'vence'} ${diaMes(vencimento)}`;
  const dias = Math.round((Date.parse(vencimento) - Date.parse(hoje())) / 86_400_000);
  let quando = `vence ${diaMes(vencimento)}`;
  if (passou) quando = `atrasada, venceu ${diaMes(vencimento)}`;
  else if (dias === 0) quando = 'vence hoje';
  else if (dias === 1) quando = 'vence amanhã';
  else if (dias <= 7) quando = `vence em ${dias} dias`;
  return situacao === 'guardada' ? `Guardada · ${quando}` : quando[0].toUpperCase() + quando.slice(1);
}

const linhaPrazo = (vencimento, situacao) => el('small', { className: situacao !== 'paga' && vencimento < hoje() ? 'atrasada' : '', textContent: prazo(vencimento, situacao) });

const ETAPAS = {
  aberta: { agora: 'ainda não guardada', acao: 'marcar como guardada', aviso: 'voltou para a guardar' },
  guardada: { agora: 'guardada', acao: 'marcar como paga', aviso: 'dinheiro guardado', icone: 'caixinha' },
  paga: { agora: 'paga', acao: 'voltar para não guardada', aviso: 'paga', icone: 'feito' },
};
let ultimoToque = 0;

/** Linha com o botão que avança a situação de uma conta ou de todas as contas de uma fatura. */
function linhaPagavel({ id, nome, contas, situacao, conteudo }) {
  const etapa = ETAPAS[situacao];
  const marca = el('button', { type: 'button', id, className: 'marca', ariaLabel: `${nome}: ${etapa.agora}. Toque para ${etapa.acao}.` },
    el('span', {}, ...(etapa.icone ? [icone(etapa.icone)] : [])));
  const antes = new Map(contas.map((c) => [c.id, c.situacao]));
  marca.addEventListener('click', () => {
    // A lista se reorganiza a cada toque: ignora um segundo toque rápido, que cairia em outra conta.
    if (Date.now() - ultimoToque < 450) return;
    ultimoToque = Date.now();
    const novas = avancar(dados.contas, antes, situacao);
    if (!comMovimento(() => salvar(novas))) return;
    animar($(id)?.firstElementChild, { transform: ['scale(.6)', 'scale(1.2)', 'none'] }, { duration: 300 });
    $(id)?.focus({ preventScroll: true });
    avisar(`${nome}: ${ETAPAS[novas.find((c) => antes.has(c.id)).situacao].aviso}.`,
      () => comMovimento(() => salvar(dados.contas.map((c) => (antes.has(c.id) ? { ...c, situacao: antes.get(c.id) } : c)))));
  });
  return comChave(el('li', { className: `conta ${situacao}` }, marca, conteudo), id);
}

function desenharConta(c, onde) {
  const cartao = cartaoDe(c.cartao);
  const detalhe = [onde !== 'cartao' && cartao?.nome, c.total && `parcela ${c.numero}/${c.total}`, c.fixa && 'recorrente'].filter(Boolean).join(' · ');
  const texto = el('span', { className: 'texto' }, el('strong', { textContent: c.nome }), linhaPrazo(c.vencimento, c.situacao));
  if (detalhe) texto.append(el('small', {}, ...(cartao && onde !== 'cartao' ? [comCor(el('i', { className: 'ponto' }), cartao)] : []), detalhe));
  const conteudo = el('button', { type: 'button', className: 'item', title: 'Editar' }, texto,
    el('span', { className: 'valor', textContent: formatar(c.valor) }), icone('editar'));
  conteudo.addEventListener('click', () => abrir(c));
  return linhaPagavel({ id: `${onde}-${c.id}`, nome: c.nome, contas: [c], situacao: c.situacao, conteudo });
}

function desenharFatura({ cartao, contas, total, aberto, situacao, vencimento }) {
  const quantas = plural(contas.length, 'conta', 'contas') + (aberto && aberto < total ? ` · falta guardar ${formatar(aberto)}` : '');
  const conteudo = el('a', { className: 'item', href: `#cartao-${cartao.id}` },
    el('span', { className: 'texto' }, el('strong', { textContent: `Fatura ${cartao.nome}` }), linhaPrazo(vencimento, situacao),
      el('small', {}, comCor(el('i', { className: 'ponto' }), cartao), quantas)),
    el('span', { className: 'valor', textContent: formatar(total) }), icone('avancar'));
  return linhaPagavel({ id: `fatura-${cartao.id}`, nome: `Fatura ${cartao.nome}`, contas, situacao, conteudo });
}

/** Cartão colorido com o valor da fatura do mês; acao fica no canto de cima. */
function rostoDoCartao(tag, props, cartao, fatura, acao) {
  return comCor(el(tag, { className: 'cartao', ...props },
    el('span', {}, el('strong', { textContent: cartao.nome }), acao),
    el('span', {},
      el('span', {}, el('small', { textContent: `Fatura de ${nomeMes(mes, 'long')}` }), el('b', { className: 'quantia-grande', textContent: formatar(fatura?.total ?? 0) })),
      el('small', { textContent: `Vence dia ${cartao.dia}` }))), cartao);
}

function desenharCartoes({ faturas }) {
  $('lista-cartoes').replaceChildren(...dados.cartoes.map((c) => rostoDoCartao('a', { href: `#cartao-${c.id}` }, c, faturas.find((f) => f.cartao === c), icone('avancar'))));
  if (!dados.cartoes.length) $('lista-cartoes').append(vazio('cartao', 'Nenhum cartão cadastrado', 'Toque no + para cadastrar o primeiro.'));
}

function desenharCartaoAberto({ faturas }) {
  const cartao = cartaoAberto();
  $('detalhe-cartao').replaceChildren();
  desenharMeses('meses-cartao', cartao ? dados.contas.filter((c) => c.cartao === cartao.id) : [], cartao?.id);
  if (!cartao) return;
  const fatura = faturas.find((f) => f.cartao === cartao);
  const editar = el('button', { type: 'button', className: 'editar-cartao', ariaLabel: `Editar cartão ${cartao.nome}` }, icone('editar'), 'Editar');
  editar.addEventListener('click', () => abrirCartao(cartao));
  $('detalhe-cartao').append(rostoDoCartao('div', {}, cartao, fatura, editar), fatura
    ? bloco(plural(fatura.contas.length, 'conta nesta fatura', 'contas nesta fatura'), fatura.total, fatura.contas.map((c) => desenharConta(c, 'cartao')))
    : vazio('contas', 'Nada nesta fatura', 'Toque no + para anotar uma conta neste cartão.'));
}

// ---------- Formulário ----------

const NOVO_CARTAO = 'novo';

function mostrarErro(aviso, campo, texto) {
  $(aviso).textContent = texto;
  campo.setAttribute('aria-invalid', 'true');
  campo.focus();
}

function limparErro(formulario, aviso) {
  $(aviso).textContent = '';
  for (const e of formulario.querySelectorAll('[aria-invalid]')) e.removeAttribute('aria-invalid');
}

function preencherCartoes(escolhido = '') {
  campos.cartao.replaceChildren(new Option('Sem cartão', ''),
    ...dados.cartoes.map((c) => new Option(c.nome, c.id)), new Option('+ Cadastrar cartão…', NOVO_CARTAO));
  campos.cartao.value = escolhido;
}

/** Oferece as faturas de um ano antes a um ano depois do mês escolhido. */
function preencherFaturas(escolhida) {
  const cartao = dados.cartoes.find((c) => c.id === campos.cartao.value);
  if (!cartao) return;
  campos.fatura.replaceChildren(...Array.from({ length: 25 }, (_, i) => {
    const m = somarMeses(`${escolhida}-01`, i - 12).slice(0, 7);
    return new Option(`${nomeMes(m, 'long')} (vence ${diaMes(vencimentoDaFatura(cartao, m))})`, m);
  }));
  campos.fatura.value = escolhida;
}

function ajustarFormulario() {
  const noCartao = Boolean(campos.cartao.value);
  $('campo-vencimento').hidden = noCartao;
  $('campo-fatura').hidden = !noCartao;
  const parcelada = !editando?.serie && campos.repeticao.value === 'parcelada';
  $('campos-parcelas').hidden = !parcelada;
  $('dica-parcelas').hidden = !parcelada || !editando;
  $('rotulo-valor').textContent = parcelada || editando?.total ? 'Valor de cada parcela' : 'Valor';
  $('rotulo-vencimento').textContent = parcelada ? 'Vencimento desta parcela' : 'Vencimento';
  $('rotulo-fatura').textContent = parcelada ? 'Fatura desta parcela' : 'Fatura';
}

function abrir(conta = null, cartaoInicial = '') {
  editando = conta;
  form.reset();
  limparErro(form, 'erro');
  $('dialogo-titulo').textContent = !conta ? 'Nova conta' : conta.total ? `Parcela ${conta.numero} de ${conta.total}` : 'Editar conta';
  $('dialogo-detalhe').textContent = conta?.total ? `Termina em ${nomeMes(somarMeses(conta.vencimento, conta.total - conta.numero, 1), 'long')}` : '';
  $('campo-repeticao').hidden = Boolean(conta?.serie);
  $('campo-alcance').hidden = !conta?.serie;
  $('campo-situacao').hidden = !conta;
  $('excluir').hidden = !conta;
  if (conta) {
    campos.nome.value = conta.nome;
    campos.valor.value = paraCampo(conta.valor);
    campos.vencimento.value = conta.vencimento;
    campos.situacao.value = conta.situacao;
  } else {
    campos.vencimento.value = hoje().startsWith(mes) ? hoje() : `${mes}-01`;
  }
  preencherCartoes(conta?.cartao ?? cartaoInicial);
  preencherFaturas(conta?.vencimento.slice(0, 7) ?? faturaSugerida());
  ajustarFormulario();
  abrirJanela($('dialogo'));
  $('dialogo').scrollTop = 0;
  if (!conta) campos.valor.focus();
}

function enviar(evento) {
  evento.preventDefault();
  limparErro(form, 'erro');
  const erro = (campo, texto) => mostrarErro('erro', campo, texto);
  const nome = campos.nome.value.trim();
  if (!nome) return erro(campos.nome, 'Dê um nome para a conta, como Aluguel.');
  const valor = lerValor(campos.valor.value);
  if (valor === null) return erro(campos.valor, 'Informe um valor maior que zero, como 49,90.');
  const cartao = dados.cartoes.find((c) => c.id === campos.cartao.value);
  const vencimento = cartao ? vencimentoDaFatura(cartao, campos.fatura.value) : campos.vencimento.value;
  if (!dataValida(vencimento)) return erro(campos.vencimento, 'Informe uma data válida.');

  const base = { nome, valor, vencimento, cartao: cartao?.id ?? '' };
  // Conta que já é de uma série mantém a repetição que tem.
  const repeticao = editando?.serie ? 'unica' : campos.repeticao.value;
  const atual = Number(campos.atual.value);
  const total = Number(campos.total.value);
  if (repeticao === 'parcelada') {
    if (!Number.isInteger(total) || total < 2 || total > MAXIMO_PARCELAS) return erro(campos.total, `O total de parcelas deve ficar entre 2 e ${MAXIMO_PARCELAS}.`);
    if (!Number.isInteger(atual) || atual < 1 || atual > total) return erro(campos.atual, `A parcela atual deve ficar entre 1 e ${total}.`);
  }
  let contas;
  if (!editando) contas = [...dados.contas, ...criarContas(base, repeticao, atual, total, cartao?.dia)];
  else {
    contas = repeticao === 'unica' ? editarConta(dados.contas, editando, base, campos.alcance.value, cartao?.dia)
      : repetirConta(dados.contas, editando, base, repeticao, atual, total, cartao?.dia);
    contas = contas.map((c) => (c.id === editando.id ? { ...c, situacao: campos.situacao.value } : c));
  }
  if (!salvar(contas)) return erro(campos.valor, 'Não foi possível salvar neste navegador.');
  $('dialogo').close();
  if (!vencimento.startsWith(mes)) avisar(`Conta salva em ${nomeMes(vencimento, 'long')}.`);
  navigator.storage?.persist?.();
}

async function excluir() {
  const alvo = editando;
  const alcance = campos.alcance.value;
  const pergunta = {
    esta: `Excluir só “${alvo.nome}” de ${diaMes(alvo.vencimento)}?`,
    proximas: `Excluir “${alvo.nome}” de ${nomeMes(alvo.vencimento, 'long')} em diante?`,
    todas: `Excluir “${alvo.nome}” de todos os meses, inclusive as já pagas?`,
  }[alcance];
  if (!await confirmar(pergunta, 'Excluir')) return;
  if (salvar(excluirConta(dados.contas, alvo, alcance))) $('dialogo').close();
}

// ---------- Cartões ----------

const formCartao = $('formulario-cartao');
const camposCartao = formCartao.elements;

function abrirCartao(cartao = null) {
  editandoCartao = cartao;
  formCartao.reset();
  limparErro(formCartao, 'erro-cartao');
  $('dialogo-cartao-titulo').textContent = cartao ? 'Editar cartão' : 'Novo cartão';
  $('excluir-cartao').hidden = !cartao;
  if (cartao) {
    camposCartao.nome.value = cartao.nome;
    camposCartao.dia.value = cartao.dia;
  }
  abrirJanela($('dialogo-cartao'));
}

function enviarCartao(evento) {
  evento.preventDefault();
  limparErro(formCartao, 'erro-cartao');
  const erro = (campo, texto) => mostrarErro('erro-cartao', campo, texto);
  const nome = camposCartao.nome.value.trim();
  const dia = Number(camposCartao.dia.value);
  if (!nome) return erro(camposCartao.nome, 'Dê um nome para o cartão, como Nubank.');
  if (cartaoRepetido(dados.cartoes, nome, editandoCartao?.id)) return erro(camposCartao.nome, 'Já existe um cartão com esse nome.');
  if (!Number.isInteger(dia) || dia < 1 || dia > 31) return erro(camposCartao.dia, 'O dia do vencimento deve ficar entre 1 e 31.');

  const cartao = { id: editandoCartao?.id ?? crypto.randomUUID(), nome, dia };
  const cartoes = editandoCartao ? dados.cartoes.map((c) => (c.id === cartao.id ? cartao : c)) : [...dados.cartoes, cartao];
  const contas = editandoCartao && editandoCartao.dia !== dia ? mudarDiaDoCartao(dados.contas, cartao) : dados.contas;
  if (!salvar(contas, cartoes)) return erro(camposCartao.nome, 'Não foi possível salvar neste navegador.');
  $('dialogo-cartao').close();
  // Cadastro feito no meio de uma conta: volta para ela com o cartão já escolhido.
  if ($('dialogo').open) {
    preencherCartoes(cartao.id);
    preencherFaturas(faturaSugerida());
    ajustarFormulario();
  }
}

async function excluirCartao() {
  const alvo = editandoCartao;
  const usadas = dados.contas.some((c) => c.cartao === alvo.id);
  if (!await confirmar(`Excluir o cartão “${alvo.nome}”?${usadas ? ' As contas dele não serão apagadas: ficam sem cartão.' : ''}`, 'Excluir cartão')) return;
  const contas = dados.contas.map((c) => (c.cartao === alvo.id ? { ...c, cartao: '' } : c));
  if (salvar(contas, dados.cartoes.filter((c) => c.id !== alvo.id))) $('dialogo-cartao').close();
  if (location.hash === `#cartao-${alvo.id}`) location.replace('#cartoes');
}

/** Mês da fatura sugerida: em conta nova, pula a deste mês se ela já venceu. */
function faturaSugerida() {
  const m = dataValida(campos.vencimento.value) ? campos.vencimento.value.slice(0, 7) : mes;
  const cartao = dados.cartoes.find((c) => c.id === campos.cartao.value);
  const venceu = !editando && cartao && m === hoje().slice(0, 7) && vencimentoDaFatura(cartao, m) < hoje();
  return venceu ? somarMeses(`${m}-01`, 1).slice(0, 7) : m;
}

function escolherCartao() {
  if (campos.cartao.value === NOVO_CARTAO) {
    campos.cartao.value = '';
    abrirCartao();
  }
  preencherFaturas(faturaSugerida());
  ajustarFormulario();
}

// ---------- Backup ----------

function baixarBackup() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' }));
  el('a', { href: url, download: `financas-backup-${hoje()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  lembrarEm(30, hoje());
  comMovimento(() => { desenhar(); return true; });
  avisar('Backup gerado. Guarde o arquivo fora deste aparelho.');
}

async function importar(evento) {
  const arquivo = evento.target.files[0];
  evento.target.value = '';
  if (!arquivo) return;
  let novos;
  let antigo = false;
  try {
    const lido = JSON.parse(await arquivo.text());
    novos = validarDados(lido, hoje());
    antigo = lido.versao === 1;
  } catch (e) {
    return avisar(e instanceof SyntaxError ? 'Este arquivo não é um backup válido.' : e.message);
  }
  const nota = antigo ? ' O backup é da versão antiga: receitas e limites não serão trazidos.' : '';
  if (await confirmar(`Substituir tudo o que está anotado aqui pelo backup?${nota}`, 'Substituir') && salvar(novos.contas, novos.cartoes)) avisar('Backup restaurado.');
}

// ---------- Eventos ----------

function irPara(novo) {
  const lado = Math.sign(novo.localeCompare(mes));
  mes = novo;
  const contas = completarFixas(dados.contas, mes, hoje().slice(0, 7));
  if (contas === dados.contas || !salvar(contas)) desenhar();
  if (lado) {
    entrar({ x: lado * 28, soMes: true });
    animar($('mes-titulo'), { opacity: [0, 1], transform: [`translateX(${lado * 12}px)`, 'none'] });
  }
}

function mudarMes(n) {
  const [a, m] = mes.split('-').map(Number);
  irPara(new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7));
}

$('mes-anterior').addEventListener('click', () => mudarMes(-1));
$('mes-seguinte').addEventListener('click', () => mudarMes(1));
$('novo').addEventListener('click', () => (telaAtual() === 'cartoes' ? abrirCartao() : abrir(null, cartaoAberto()?.id)));
$('cancelar').addEventListener('click', () => $('dialogo').close());
$('excluir').addEventListener('click', excluir);
$('exportar').addEventListener('click', baixarBackup);
$('lembrete-baixar').addEventListener('click', baixarBackup);
$('lembrete-depois').addEventListener('click', () => { lembrarEm(7); comMovimento(() => { desenhar(); return true; }); });
$('importar').addEventListener('change', importar);
form.addEventListener('submit', enviar);
campos.cartao.addEventListener('change', escolherCartao);
campos.fatura.addEventListener('change', () => { campos.vencimento.value = vencimentoDaFatura(dados.cartoes.find((c) => c.id === campos.cartao.value), campos.fatura.value); });
formCartao.addEventListener('submit', enviarCartao);
$('cancelar-cartao').addEventListener('click', () => $('dialogo-cartao').close());
$('excluir-cartao').addEventListener('click', excluirCartao);
for (const opcao of campos.repeticao) opcao.addEventListener('change', ajustarFormulario);
let telaAnterior = telaAtual();
window.addEventListener('hashchange', () => {
  $('aviso').hidden = true;
  desenhar();
  window.scrollTo(0, 0);
  const tela = telaAtual();
  if (tela === 'cartao') entrar({ x: 40 });
  else if (telaAnterior === 'cartao') entrar({ x: -40 });
  else entrar({ y: 14 });
  telaAnterior = tela;
});
// Mantém duas abas abertas em sincronia.
window.addEventListener('storage', (e) => { if (e.key === CHAVE || e.key === null) { dados = carregar(); desenhar(); } });

let convite = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); convite = e; $('painel-instalar').hidden = false; });
$('instalar').addEventListener('click', () => { convite?.prompt(); convite = null; $('painel-instalar').hidden = true; });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.error('Modo offline indisponível:', e));

irPara(mes);
entrar({ y: 14 });
