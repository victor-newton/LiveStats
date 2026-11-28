// @ts-check
// Converte um texto HTML FIXO (os artigos de artigos.js e a miniatura de demos.js, escritos por quem mantém a ajuda) em nós do DOM,
// por meio do DOMParser: o texto é analisado num documento inerte (nada executa) e só os nós são movidos para a página.
// REGRA: só constantes do código passam por aqui. Valor vindo de fora (nome do usuário, resposta da api) entra sempre por textContent.

/**
 * @param {string} html
 * @returns {DocumentFragment}
 */
export function fragmento(html) {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html');
  const frag = document.createDocumentFragment();
  frag.append(...doc.body.childNodes);
  return frag;
}
