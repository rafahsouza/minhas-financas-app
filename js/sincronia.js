// Conversa com o repositório privado do GitHub em que o usuário guarda uma cópia das contas.
// Conexão: { repo: 'usuario/repositorio', chave }. A chave só é enviada para api.github.com.

const API = 'https://api.github.com/repos/';
const ARQUIVO = 'contas.json';

/** passageiro: vale tentar de novo sozinho, sem o usuário fazer nada. */
export class ErroDoGitHub extends Error {
  constructor(texto, passageiro = false) {
    super(texto);
    this.passageiro = passageiro;
  }
}

/** Aceita "usuario/repositorio" ou o endereço completo. Devolve "usuario/repositorio" ou null. */
export function lerRepositorio(texto) {
  const m = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(texto.trim());
  return m && !/^\.+$/.test(m[2]) ? `${m[1]}/${m[2]}` : null;
}

async function pedir({ repo, chave }, caminho, aceitos, opcoes = {}) {
  let r;
  try {
    r = await fetch(`${API}${repo}${caminho}`, {
      ...opcoes,
      // Sem isso, o navegador poderia repetir por um minuto uma resposta antiga.
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${chave}` },
    });
  } catch {
    throw new ErroDoGitHub('Sem conexão com o GitHub. As mudanças estão neste aparelho e serão enviadas depois.', true);
  }
  if (r.ok || aceitos.includes(r.status)) return r;
  if (r.status === 401) throw new ErroDoGitHub('A chave não vale mais ou foi digitada errado. Confira ou crie outra no GitHub e conecte de novo.');
  if (r.status === 429 || r.status >= 500 || r.headers.get('x-ratelimit-remaining') === '0' || r.headers.has('retry-after')) {
    throw new ErroDoGitHub('O GitHub está ocupado. Vou tentar de novo daqui a pouco.', true);
  }
  if (r.status === 403) throw new ErroDoGitHub('A chave não tem permissão. Ela precisa de “Contents: Read and write” neste repositório.');
  if (r.status === 404) throw new ErroDoGitHub('Repositório não encontrado. Confira o nome e se a chave dá acesso a ele.');
  throw new ErroDoGitHub(`O GitHub recusou o pedido (erro ${r.status}).`);
}

/** Impede que as contas vão para um repositório que qualquer pessoa possa ver. */
async function exigirPrivado(conexao) {
  const { private: privado } = await (await pedir(conexao, '', [])).json();
  if (privado !== true) throw new ErroDoGitHub('Este repositório é público, e suas contas ficariam à vista de todos. Use um repositório privado.');
}

const lerBase64 = (texto) => new TextDecoder().decode(Uint8Array.from(atob(texto.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

function paraBase64(texto) {
  let binario = '';
  for (const byte of new TextEncoder().encode(texto)) binario += String.fromCharCode(byte);
  return btoa(binario);
}

/** Devolve { sha, texto }, ou null se ainda não houver cópia. */
export async function baixar(conexao) {
  await exigirPrivado(conexao);
  const r = await pedir(conexao, `/contents/${ARQUIVO}`, [404]);
  if (r.status === 404) return null;
  let arquivo = await r.json();
  const { sha } = arquivo;
  // Acima de 1 MB, o conteúdo vem por outro caminho.
  if (arquivo.encoding !== 'base64') arquivo = await (await pedir(conexao, `/git/blobs/${sha}`, [])).json();
  return { sha, texto: lerBase64(arquivo.content) };
}

/** Devolve false se outro aparelho tiver enviado antes; aí é preciso baixar e juntar de novo. */
export async function enviar(conexao, texto, sha) {
  const corpo = JSON.stringify({ message: 'Atualiza as contas', content: paraBase64(texto), ...(sha && { sha }) });
  return (await pedir(conexao, `/contents/${ARQUIVO}`, [409, 422], { method: 'PUT', body: corpo })).ok;
}
