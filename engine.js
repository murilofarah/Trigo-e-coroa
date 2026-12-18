// Regras do jogo "Trigo & Coroa" — funções puras, sem DOM.
(function (root) {
  const CIDADES = [
    { id: 'valmora', nome: 'Valmora', cor: '#b3261e' },
    { id: 'pedralta', nome: 'Pedralta', cor: '#1f4fa3' },
    { id: 'castelrio', nome: 'Castelrio', cor: '#2e7d32' },
    { id: 'torrebranca', nome: 'Torrebranca', cor: '#6a3fa0' }
  ];
  const TITULOS = ['Burguês', 'Cavaleiro', 'Alcaide', 'Visconde', 'Conde', 'Marquês', 'Duque', 'Soberano'];
  const TITULOS_F = ['Burguesa', 'Dama', 'Alcaidessa', 'Viscondessa', 'Condessa', 'Marquesa', 'Duquesa', 'Soberana'];
  const LIMIAR = [0, 22, 34, 48, 64, 82, 102, 125];
  const OBRAS = {
    feiras: { nome: 'Feira', custo: 1000, info: 'Atrai mercadores e rende impostos' },
    moinhos: { nome: 'Moinho', custo: 2000, info: 'Colheita maior e mais vendas' },
    paco: { nome: 'Ala do paço', custo: 3000, info: 'Atrai nobres, muito prestígio' },
    se: { nome: 'Ala da sé', custo: 5000, info: 'Atrai clero, o maior prestígio' },
    tropas: { nome: 'Tropa de 20 soldados', custo: 500, info: 'Defende as terras e permite saquear' }
  };
  const CLIMAS = ['', 'Seca terrível', 'Ano ruim', 'Ano normal', 'Ano bom', 'Colheita excelente'];
  const JUSTICA = ['', 'Branda', 'Justa', 'Severa', 'Tirânica'];

  const r = (n) => Math.round(n);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function novoFeudo(rnd) {
    return {
      ouro: 1000, grao: 5000, terra: 10000, servos: 2000, mercadores: 25, nobres: 4, clero: 5,
      soldados: 25, feiras: 0, moinhos: 0, paco: 0, se: 0,
      alf: 20, vendas: 10, renda: 5, justica: 2, titulo: 0, idade: 22 + Math.floor(rnd() * 8)
    };
  }

  const populacao = (f) => f.servos + f.mercadores + f.nobres + f.clero + f.soldados;
  const necessidade = (f) => r((f.servos + f.mercadores + f.nobres + f.clero) * 2.5);
  const defesaMinima = (f) => r(f.terra / 250);

  function pontos(f) {
    return f.feiras + f.moinhos * 2 + f.paco * 5 + f.se * 6 +
      Math.floor(f.mercadores / 20) + f.nobres + Math.floor(f.clero / 2) +
      Math.floor(f.soldados / 25) + Math.floor(f.terra / 2500) + Math.floor(f.servos / 1000);
  }
  function tituloPorPontos(p) { let t = 0; LIMIAR.forEach((l, i) => { if (p >= l) t = i; }); return t; }

  // Sorteia o ano do jogador: clima, colheita, ratos, preços. Aplica ao celeiro.
  function rolarAno(f, rnd) {
    const clima = 1 + Math.floor(rnd() * 5);
    const cultivavel = Math.min(f.terra, f.servos * 5);
    const rend = (clima * 0.22 + rnd() * 0.3) * (1 + f.moinhos * 0.05);
    const colheita = r(cultivavel * rend);
    const ratos = rnd() < 0.25 ? r(f.grao * (0.05 + rnd() * 0.2)) : 0;
    const precoGrao = r(5 + (5 - clima) * 2 + rnd() * 4); // por 100 alqueires
    const precoTerra = r((1.4 + clima * 0.3 + rnd() * 1.2) * 10) / 10; // por jeira
    f.grao = f.grao - ratos + colheita;
    return { clima, cultivavel, colheita, ratos, precoGrao, precoTerra };
  }

  function receitas(f) {
    const jf = [0, 0.9, 1, 1.12, 1.25][f.justica];
    const alf = r((f.mercadores * 40 + f.feiras * 120 + f.nobres * 30) * f.alf / 100);
    const vendas = r((f.mercadores * 30 + f.feiras * 200 + f.moinhos * 150 + f.servos * 0.6) * f.vendas / 100);
    const renda = r((f.servos * 1.2 + f.mercadores * 20 + f.nobres * 60 + f.clero * 20) * f.renda / 100 * jf);
    const just = r((f.servos * 0.05 + f.mercadores * 0.5) * f.justica * 1.2);
    return { alf, vendas, renda, just, total: alf + vendas + renda + just };
  }

  // Compra (+) ou venda (-) de grão em alqueires e terra em jeiras.
  function negociar(f, pend, dGrao, dTerra) {
    const custoG = r(dGrao * pend.precoGrao / 100);
    const custoT = r(dTerra * pend.precoTerra);
    if (f.grao + dGrao < 0) return 'Grão insuficiente para vender.';
    if (f.terra + dTerra < 1000) return 'Você precisa manter ao menos 1.000 jeiras.';
    if (custoG + custoT > f.ouro) return 'Ouro insuficiente.';
    f.ouro -= custoG + custoT; f.grao += dGrao; f.terra += dTerra;
    return null;
  }

  function construir(f, obra, qtd) {
    const o = OBRAS[obra]; const custo = o.custo * qtd;
    if (custo > f.ouro) return 'Ouro insuficiente.';
    f.ouro -= custo;
    if (obra === 'tropas') f.soldados += 20 * qtd; else f[obra] += qtd;
    return null;
  }

  // Saque contra rival. Altera os dois feudos. Devolve texto.
  function saquear(f, alvo, nomeAlvo, rnd) {
    if (f.soldados < 20) return { ok: false, txt: 'Você precisa de pelo menos 20 soldados.' };
    const forca = f.soldados * (0.8 + rnd() * 0.5);
    const def = alvo.soldados * (0.9 + rnd() * 0.5) + 10;
    if (forca > def) {
      const fr = clamp(0.04 + (forca / def - 1) * 0.08, 0.04, 0.18);
      const terra = r(alvo.terra * fr);
      const ouro = r(alvo.ouro * fr * 0.5);
      alvo.terra -= terra; alvo.ouro -= ouro; f.terra += terra; f.ouro += ouro;
      const pA = r(f.soldados * (0.05 + rnd() * 0.1)), pD = r(alvo.soldados * (0.15 + rnd() * 0.2));
      f.soldados -= pA; alvo.soldados -= pD;
      return { ok: true, txt: `Vitória sobre ${nomeAlvo}: +${terra} jeiras e +${ouro} ouro. Baixas: ${pA} seus, ${pD} deles.` };
    }
    const pA = r(f.soldados * (0.25 + rnd() * 0.2)), pD = r(alvo.soldados * (0.05 + rnd() * 0.08));
    f.soldados -= pA; alvo.soldados -= pD;
    return { ok: false, txt: `O ataque a ${nomeAlvo} fracassou. Baixas: ${pA} seus, ${pD} deles.` };
  }

  // Fim do ano: população, salários, invasões, título. rivais = [{feudo, nome}]
  function encerrarAno(f, liberado, rnd, rivais) {
    const ev = [];
    liberado = clamp(r(liberado), 0, f.grao);
    f.grao -= liberado;
    const need = necessidade(f);
    const fed = need > 0 ? liberado / need : 1;
    const s = f.servos;
    let nasc = r(s * (0.02 + rnd() * 0.03) * Math.min(fed, 1.2));
    let mortes = r(s * (0.012 + rnd() * 0.02));
    let fome = fed < 1 ? r(s * (1 - fed) * 0.3) : 0;
    let imig = fed > 1.05 ? r(s * Math.min(fed - 1, 0.6) * 0.18 * (f.justica <= 2 ? 1 : 0.5)) : 0;
    const peso = Math.max(0, f.renda + f.justica * 4 - 18);
    let emig = r(s * peso / 300);
    let peste = 0;
    if (rnd() < 0.05) { peste = r(s * (0.1 + rnd() * 0.15)); ev.push(`A peste matou ${peste} servos.`); }
    f.servos = Math.max(100, s + nasc + imig - mortes - fome - emig - peste);
    if (fome) ev.push(`${fome} servos morreram de fome.`);
    if (imig) ev.push(`${imig} servos chegaram atraídos pela fartura.`);
    if (emig) ev.push(`${emig} servos fugiram dos impostos e da justiça.`);
    ev.push(`Nasceram ${nasc} e morreram ${mortes} de causas naturais.`);

    const dm = r(f.feiras * (0.4 + rnd() * 0.8) + rnd() * 4 - Math.max(0, f.vendas - 15) * 0.5 - Math.max(0, f.alf - 30) * 0.3 - (fed < 0.8 ? 3 : 0));
    f.mercadores = Math.max(0, f.mercadores + dm);
    const dn = r(f.paco * rnd() * 1.4 + (rnd() < 0.3 ? 1 : 0) - (f.justica === 4 && rnd() < 0.4 ? 1 : 0));
    f.nobres = Math.max(1, f.nobres + dn);
    const dc = r(f.se * (0.8 + rnd() * 1.6) + (rnd() < 0.4 ? 1 : 0));
    f.clero = Math.max(0, f.clero + dc);
    if (dm) ev.push(dm > 0 ? `${dm} mercadores se instalaram.` : `${-dm} mercadores partiram.`);
    if (dn > 0) ev.push(`${dn} nobre(s) chegaram à corte.`);
    if (dc > 0) ev.push(`${dc} clérigo(s) chegaram.`);

    const soldo = f.soldados * 3;
    f.ouro -= soldo;
    ev.push(`Soldo do exército: ${soldo} ouro.`);
    if (f.ouro < 0) {
      const des = Math.min(f.soldados, Math.ceil(-f.ouro / 3));
      f.soldados -= des; f.ouro = 0;
      ev.push(`Sem ouro para o soldo, ${des} soldados desertaram.`);
    }

    if (f.soldados < defesaMinima(f) * 0.7 && rnd() < 0.35) {
      const perda = r(f.terra * (0.05 + rnd() * 0.1));
      const forte = rivais.filter((x) => x.feudo.soldados > f.soldados).sort((a, b) => b.feudo.soldados - a.feudo.soldados)[0];
      f.terra -= perda;
      if (forte) { forte.feudo.terra += perda; ev.push(`Com a defesa fraca, ${forte.nome} tomou ${perda} jeiras suas!`); }
      else ev.push(`Salteadores tomaram ${perda} jeiras das suas fronteiras.`);
    }

    f.idade += 1;
    const p = pontos(f);
    const t = tituloPorPontos(p);
    if (t > f.titulo) { f.titulo = t; ev.push(`SUBIU DE TÍTULO: agora é ${TITULOS[t]}!`); }
    return { ev, pontos: p, fome: fed };
  }

  const api = { CIDADES, TITULOS, TITULOS_F, LIMIAR, OBRAS, CLIMAS, JUSTICA, novoFeudo, populacao, necessidade,
    defesaMinima, pontos, tituloPorPontos, rolarAno, receitas, negociar, construir, saquear, encerrarAno };
  if (typeof module !== 'undefined') module.exports = api; else root.Regras = api;
})(this);
