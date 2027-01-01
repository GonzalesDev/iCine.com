/* iCine Player.
   Uso pelo app:  window.icinePlayer.assistir({ titulo, original, ano, tmdbId, serie, temporada, episodio })  */
(function () {
  'use strict';

  var LS_KEY = 'icine_fontes_v1';
  var LS_PROG = 'icine_progresso_v1';
  var atual = null; // {chave, titulo, original, ano, tmdbId, serie, temporada, episodio, capa}
  function lerProgresso() { try { return JSON.parse(localStorage.getItem(LS_PROG) || '{}'); } catch (e) { return {}; } }
  function gravarProgresso(mapa) { try { localStorage.setItem(LS_PROG, JSON.stringify(mapa)); } catch (e) {} }
  function chaveProgresso(p) { return (p.serie ? 'tv:' : 'movie:') + p.tmdbId; }
  function salvarPosicao() {
    if (!atual || !video.duration || !isFinite(video.duration)) return;
    var mapa = lerProgresso(), t = video.currentTime, d = video.duration;
    if (t < 30) return;
    if (t / d > 0.95) {
      if (atual.serie) mapa[atual.chave] = Object.assign({}, atual, { episodio: (+atual.episodio || 1) + 1, tempo: 0, duracao: 0, proximo: true, quando: Date.now() });
      else delete mapa[atual.chave];
    } else {
      mapa[atual.chave] = Object.assign({}, atual, { tempo: Math.floor(t), duracao: Math.floor(d), proximo: false, quando: Date.now() });
    }
    gravarProgresso(mapa);
  }
  function registrarExterno() {
    if (!atual) return;
    var mapa = lerProgresso(), salvo = mapa[atual.chave];
    mapa[atual.chave] = Object.assign({}, atual, { tempo: salvo?.tempo || 1, duracao: salvo?.duracao || 0, proximo: false, externo: true, quando: Date.now() });
    gravarProgresso(mapa);
  }
  document.addEventListener('click', function (e) { if (e.target.closest('.icp-abrir-fora')) registrarExterno(); });
  var LS_DOMINIOS_HTTP = 'icine_dominios_sem_https_v1';
  var TTL_DOMINIO_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias antes de retestar automaticamente
  var HLS_URL = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js'; // biblioteca do player (não é fonte de vídeo)

  // ---------- fonte de vídeo (fixa, a mesma para todos) ----------
  // Manifest do catálogo do iCine (servidor do próprio dono do app). Não há mais configuração pelo usuário.
  var FONTE_MANIFEST = 'https://fenixflix.fenixhub.online/manifest.json';
  try { localStorage.removeItem(LS_KEY); } catch (e) {} // apaga fontes pessoais salvas por versões antigas
  function lerFonte() { return { tipo: 'addon', nome: 'iCine', url: FONTE_MANIFEST }; }

  // ---------- cache de domínios que falharam em https:// ----------
  function lerDominiosSemHttps() {
    try {
      var bruto = JSON.parse(localStorage.getItem(LS_DOMINIOS_HTTP) || '{}');
      if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return {};
      var agora = Date.now(), limpo = {};
      Object.keys(bruto).forEach(function (host) {
        var ts = Number(bruto[host]);
        if (ts > 0 && (agora - ts) < TTL_DOMINIO_MS) limpo[host] = ts;
      });
      return limpo;
    } catch (e) { return {}; }
  }
  function gravarDominiosSemHttps(mapa) {
    try {
      if (Object.keys(mapa).length) localStorage.setItem(LS_DOMINIOS_HTTP, JSON.stringify(mapa));
      else localStorage.removeItem(LS_DOMINIOS_HTTP);
    } catch (e) {}
  }
  var dominiosSemHttps = lerDominiosSemHttps();
  function chaveHost(url) { return hostSeguro(url).toLowerCase(); }
  function dominioFalhouHttps(url) { var h = chaveHost(url); return !!(h && dominiosSemHttps[h]); }
  function marcarDominioSemHttps(url) {
    var h = chaveHost(url);
    if (!h) return;
    dominiosSemHttps[h] = Date.now();
    gravarDominiosSemHttps(dominiosSemHttps);
  }
  function desmarcarDominioSemHttps(url) {
    var h = chaveHost(url);
    if (!h || !dominiosSemHttps[h]) return;
    delete dominiosSemHttps[h];
    gravarDominiosSemHttps(dominiosSemHttps);
  }
  function qtdDominiosSemHttps() { return Object.keys(dominiosSemHttps).length; }

  var fonte = lerFonte();
  var catalogo = null;        // {itens:[...], de: assinatura da fonte} (M3U / Xtream)
  var carregando = null;      // promessa em andamento (M3U / Xtream)

  // Cache em memória só para o formato Saimo (fatiado por letra)
  var saimoCache = novoCacheSaimo('');
  function novoCacheSaimo(sig) {
    return { de: sig, indice: null, indiceP: null, filmesLetra: {}, seriesLetra: {}, pedacos: {}, busca: null, fichas: null, extras: {} };
  }
  function garantirCacheSaimo(f) {
    var sig = assinatura(f);
    if (saimoCache.de !== sig) saimoCache = novoCacheSaimo(sig);
    return saimoCache;
  }

  // ---------- utilidades ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function normalizar(t) {
    return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\[[^\]]*\]/g, ' ').replace(/\((?:19|20)\d{2}\)/g, ' ')
      .replace(/\b(4k|uhd|2160p|1080p|720p|480p|fhd|hd|sd|hdr|dublado|dub|legendado|leg|dual|audio|nacional|pt-?br|web-?dl|bluray|brrip|webrip|h264|h265|x264|x265)\b/g, ' ')
      .replace(/&/g, ' e ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function assinatura(f) { return f ? [f.tipo, f.url || f.servidor, f.usuario].join('|') : ''; }
  function erroFonte(msg, causa) { var e = new Error(msg); e.amigavel = true; e.causa = causa; return e; }

  function explicarFalha(err, urlAlvo) {
    if (err && err.amigavel) return err.message;
    var http = /^http:\/\//i.test(urlAlvo || '');
    if (http && location.protocol === 'https:')
      return 'Sua fonte usa o endereço http:// e o iCine abre em https://. O navegador bloqueia essa mistura. Peça ao seu provedor um endereço https:// da lista.';
    return 'Não consegui acessar a sua fonte. Pode ser endereço errado, servidor fora do ar ou bloqueio de CORS (o servidor não permite ser lido por este site).';
  }
  function ehHttpInseguro(url) {
    return /^http:\/\//i.test(String(url || '')) && location.protocol === 'https:';
  }
  function tentarUpgradeHttps(url) {
    return String(url || '')
      .replace(/^http:\/\/([^\/:]+):80(?=\/|$)/i, 'https://$1')
      .replace(/^http:\/\//i, 'https://');
  }
  function hostSeguro(url) {
    try { return new URL(url).host; } catch (e) { return ''; }
  }
  // 0 = já é https:// (ou página em http), 1 = http:// ainda não testado, 2 = http:// que já falhou em https://
  function tierHttps(url) {
    if (!ehHttpInseguro(url)) return 0;
    return dominioFalhouHttps(url) ? 2 : 1;
  }
  function priorizarPorHttps(lista) {
    return lista.map(function (it, idx) { return { it: it, idx: idx }; }).sort(function (a, b) {
      var ta = tierHttps(a.it.url), tb = tierHttps(b.it.url);
      if (ta !== tb) return ta - tb;
      return a.idx - b.idx;
    }).map(function (x) { return x.it; });
  }

  // ---------- leitura da fonte (M3U / Xtream) ----------
  function classificarM3U(e) {
    var nome = e.nome, grupo = e.grupo || '';
    var ep = nome.match(/^(.*?)[\s._-]*[Ss](\d{1,2})\s*[Ee](\d{1,3})\b/) || nome.match(/^(.*?)[\s._-]+(\d{1,2})x(\d{1,3})\b/);
    if (ep) { e.tipo = 'ep'; e.serieNorm = normalizar(ep[1]); e.t = +ep[2]; e.e = +ep[3]; return; }
    if (/canais|ao vivo|\btv\b|esporte|radio|24h|news|abertos/i.test(grupo)) { e.tipo = 'live'; return; }
    e.tipo = 'movie';
  }
  function parseM3U(texto) {
    var linhas = texto.split(/\r?\n/), saida = [], atual = null, m;
    linhas.forEach(function (l) {
      l = l.trim();
      if (l.indexOf('#EXTINF') === 0) {
        atual = { nome: (l.split(',').pop() || '').trim() || 'Sem nome', grupo: '' };
        if ((m = l.match(/group-title="([^"]*)"/))) atual.grupo = m[1];
      } else if (l && l[0] !== '#' && atual) {
        atual.url = l; atual.norm = normalizar(atual.nome); classificarM3U(atual); saida.push(atual); atual = null;
      }
    });
    return saida;
  }

  function buscarJSON(url) {
    return fetch(url).then(function (r) {
      if (r.status === 401 || r.status === 403) throw erroFonte('A fonte recusou o acesso (erro ' + r.status + '). Confira usuário e senha.');
      if (!r.ok) throw erroFonte('A fonte respondeu com erro ' + r.status + '.', r.status);
      return r.json();
    });
  }
  function baseXtream(f) { return f.servidor + '/player_api.php?username=' + encodeURIComponent(f.usuario) + '&password=' + encodeURIComponent(f.senha); }

  function carregarCatalogo(f) {
    var sig = assinatura(f);
    if (catalogo && catalogo.de === sig) return Promise.resolve(catalogo.itens);
    if (carregando && carregando.de === sig) return carregando.p;
    var alvo = f.url || f.servidor, p;
    if (f.tipo === 'm3u') {
      p = fetch(f.url).then(function (r) {
        if (r.status === 401 || r.status === 403) throw erroFonte('A fonte recusou o acesso (erro ' + r.status + ').');
        if (!r.ok) throw erroFonte('A fonte respondeu com erro ' + r.status + '. Confira o endereço da lista.');
        return r.text();
      }).then(function (t) {
        if (t.indexOf('#EXTM3U') === -1 && t.indexOf('#EXTINF') === -1) throw erroFonte('O endereço respondeu, mas não parece uma lista M3U.');
        return parseM3U(t);
      });
    } else {
      var base = baseXtream(f);
      var pegar = function (acao, tipo) {
        return buscarJSON(base + '&action=' + acao).then(function (lista) {
          return (Array.isArray(lista) ? lista : []).map(function (s) {
            var nome = s.name || '';
            if (tipo === 'movie') return { nome: nome, norm: normalizar(nome), tipo: 'movie', grupo: '',
              url: f.servidor + '/movie/' + encodeURIComponent(f.usuario) + '/' + encodeURIComponent(f.senha) + '/' + s.stream_id + '.' + (s.container_extension || 'mp4') };
            return { nome: nome, norm: normalizar(nome), tipo: 'serie', serieId: s.series_id, grupo: '' };
          });
        });
      };
      p = Promise.all([pegar('get_vod_streams', 'movie'), pegar('get_series', 'serie')]).then(function (a) {
        if (!a[0].length && !a[1].length) throw erroFonte('Usuário ou senha incorretos, ou a conta não tem filmes e séries.');
        return a[0].concat(a[1]);
      });
    }
    carregando = { de: sig, p: p.then(function (itens) { catalogo = { de: sig, itens: itens }; carregando = null; return itens; },
      function (e) { carregando = null; throw (e && e.amigavel ? e : erroFonte(explicarFalha(e, alvo))); }) };
    return carregando.p;
  }

  // ---------- leitura da fonte (Formato Saimo) ----------
  function normalizarBaseSaimo(url) {
    return String(url || '').trim().replace(/\/indice\.txt(\?.*)?$/i, '').replace(/\/+$/, '') + '/';
  }
  function letraDoTitulo(t) {
    var limpo = String(t || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    if (!limpo) return '#';
    var c = limpo.charAt(0);
    return (c >= 'A' && c <= 'Z') ? c : '#';
  }
  function letrasCandidatas(titulos) {
    var saida = [];
    function add(t) {
      if (!t) return;
      var l = letraDoTitulo(t);
      if (saida.indexOf(l) === -1) saida.push(l);
      var semArt = String(t).trim().replace(/^(o|a|os|as|um|uma|the|an)\s+/i, '');
      if (semArt && semArt !== t) {
        var l2 = letraDoTitulo(semArt);
        if (saida.indexOf(l2) === -1) saida.push(l2);
      }
    }
    titulos.forEach(add);
    return saida;
  }
  function buscarTextoSaimo(url, opcional) {
    return fetch(url).then(function (r) {
      if (opcional && (r.status === 404 || r.status === 403)) return null;
      if (r.status === 401 || r.status === 403) throw erroFonte('O catálogo recusou o acesso (erro ' + r.status + ').');
      if (!r.ok) throw erroFonte('Não encontrei o arquivo esperado no catálogo (erro ' + r.status + '). Confira o endereço.');
      return r.text();
    });
  }
  function parseIndiceSaimo(texto) {
    var limpo = String(texto || '').replace(/^\uFEFF/, '');
    if (/^\s*<(!doctype|html)\b/i.test(limpo)) {
      throw erroFonte('O endereço respondeu com uma página HTML em vez de indice.txt. Confira se é o link da pasta de filmes e séries.');
    }
    var linhas = limpo.split(/\r?\n/);
    var bases = {}, letras = {}, totalFilmes = 0, totalSeries = 0, temBase = false, temLetra = false;
    linhas.forEach(function (raw) {
      var l = raw.replace(/\r$/, '');
      if (!l.trim()) return;
      // Exceção do formato: no indice.txt a letra # começa com "#\t"
      if (l.charAt(0) === '#' && l.charAt(1) !== '\t') return;
      var mb = l.match(/^base:\s*(\d+)\s+(\S+)/i);
      if (mb) {
        bases[mb[1]] = mb[2].replace(/\/+$/, '') + '/';
        temBase = true;
        return;
      }
      var cols = l.split('\t');
      if (cols.length >= 3) {
        var letra = cols[0].trim().toUpperCase();
        var nf = parseInt(cols[1], 10);
        var ns = parseInt(cols[2], 10);
        if ((/^[A-Z]$/.test(letra) || letra === '#') && !isNaN(nf) && !isNaN(ns)) {
          letras[letra] = { filmes: nf, series: ns };
          totalFilmes += nf;
          totalSeries += ns;
          temLetra = true;
        }
      }
    });
    if (!temBase && !temLetra) {
      throw erroFonte('O endereço respondeu, mas o arquivo indice.txt não está no Formato Saimo.');
    }
    return { bases: bases, letras: letras, totalFilmes: totalFilmes, totalSeries: totalSeries };
  }
  function resolverUrlSaimo(ref, bases) {
    var r = String(ref || '').trim();
    if (!r) return null;
    if (/^https?:\/\//i.test(r)) return r;
    var m = r.match(/^(\d+):(.+)$/);
    if (!m) return null;
    var base = bases[m[1]];
    if (!base) return null;
    var resto = m[2].trim().replace(/^\/+/, '');
    if (!resto) return null;
    var idxQ = resto.search(/[?#]/);
    var caminho = idxQ > -1 ? resto.slice(0, idxQ) : resto;
    var sufixo = idxQ > -1 ? resto.slice(idxQ) : '';
    var ultimo = caminho.split('/').pop() || '';
    if (ultimo.indexOf('.') === -1) caminho += '.mp4';
    return base + caminho + sufixo;
  }
  function rotuloVersaoSaimo(v) {
    if (v === 'dub') return 'Dublado';
    if (v === 'leg') return 'Legendado';
    return v ? v.toUpperCase() : 'Fonte';
  }
  function expandirFontesSaimo(fontesStr, bases, versao) {
    var baseRot = rotuloVersaoSaimo(versao);
    var urls = String(fontesStr || '').split(',').map(function (s) { return resolverUrlSaimo(s, bases); }).filter(Boolean);
    return urls.map(function (u, idx) {
      return { url: u, versao: versao || '', rotulo: idx === 0 ? baseRot : (baseRot + ' (opção ' + (idx + 1) + ')') };
    });
  }
  function ordenarFontesSaimo(lista) {
    var pesoVersao = function (v) { return v === 'dub' ? 0 : (v === 'leg' ? 1 : 2); };
    return lista.map(function (it, idx) { return { it: it, idx: idx }; }).sort(function (a, b) {
      var ta = tierHttps(a.it.url), tb = tierHttps(b.it.url);
      if (ta !== tb) return ta - tb;
      var pa = pesoVersao(a.it.versao), pb = pesoVersao(b.it.versao);
      if (pa !== pb) return pa - pb;
      return a.idx - b.idx;
    }).map(function (x) { return x.it; });
  }
  function parseFilmesLetraSaimo(texto, bases) {
    var linhas = String(texto || '').replace(/^\uFEFF/, '').split(/\r?\n/), saida = [];
    linhas.forEach(function (l) {
      l = l.replace(/\r$/, '');
      if (!l.trim() || l.trim().charAt(0) === '#') return;
      var cols = l.split('\t');
      var titulo = (cols[0] || '').trim();
      if (!titulo || cols.length < 2) return;
      var fontes = [];
      for (var i = 1; i < cols.length; i++) {
        var c = cols[i].trim();
        var eq = c.indexOf('=');
        if (eq < 1) continue;
        var ver = c.slice(0, eq).trim().toLowerCase();
        var listaF = expandirFontesSaimo(c.slice(eq + 1), bases, ver);
        fontes = fontes.concat(listaF);
      }
      if (!fontes.length) return;
      var mAno = titulo.match(/\(((?:19|20)\d{2})\)/);
      saida.push({ nome: titulo, norm: normalizar(titulo), ano: mAno ? mAno[1] : '', fontes: ordenarFontesSaimo(fontes) });
    });
    return saida;
  }
  function parseSeriesLetraSaimo(texto) {
    var linhas = String(texto || '').replace(/^\uFEFF/, '').split(/\r?\n/), saida = [];
    linhas.forEach(function (l) {
      l = l.replace(/\r$/, '');
      if (!l.trim() || l.trim().charAt(0) === '#') return;
      var cols = l.split('\t');
      var titulo = (cols[0] || '').trim();
      var ano = (cols[1] || '').trim();
      var pedaco = (cols[2] || '').trim();
      if (!titulo || pedaco === '') return;
      saida.push({ nome: titulo, norm: normalizar(titulo), ano: ano, pedaco: pedaco });
    });
    return saida;
  }
  function parsePedacoSerieSaimo(texto, bases) {
    var linhas = String(texto || '').replace(/^\uFEFF/, '').split(/\r?\n/), blocos = [], atual = null;
    linhas.forEach(function (l) {
      l = l.replace(/\r$/, '');
      if (!l.trim() || l.trim().charAt(0) === '#') return;
      if (l.charAt(0) === '@') {
        var cols = l.slice(1).split('\t');
        var titulo = (cols[0] || '').trim();
        atual = { nome: titulo, norm: normalizar(titulo), ano: (cols[1] || '').trim(), tmdbId: (cols[2] || '').trim(), eps: [] };
        blocos.push(atual);
        return;
      }
      if (!atual) return;
      var c = l.split('\t');
      if (c.length < 4) return;
      var t = parseInt(c[0], 10), e = parseInt(c[1], 10);
      if (isNaN(t) || isNaN(e)) return;
      var ver = (c[2] || '').trim().toLowerCase();
      var fontes = expandirFontesSaimo(c[3], bases, ver);
      if (fontes.length) atual.eps.push({ t: t, e: e, versao: ver, fontes: fontes });
    });
    return blocos;
  }

  function carregarIndiceSaimo(f) {
    var cache = garantirCacheSaimo(f);
    if (cache.indice) return Promise.resolve(cache.indice);
    if (cache.indiceP) return cache.indiceP;
    var baseUrl = normalizarBaseSaimo(f.url);
    cache.indiceP = buscarTextoSaimo(baseUrl + 'indice.txt', false).then(function (txt) {
      var idx = parseIndiceSaimo(txt);
      cache.indice = idx;
      cache.indiceP = null;
      return idx;
    }, function (e) {
      cache.indiceP = null;
      throw (e && e.amigavel ? e : erroFonte(explicarFalha(e, baseUrl + 'indice.txt')));
    });
    return cache.indiceP;
  }
  function carregarFilmesLetraSaimo(f, letra, bases) {
    var cache = garantirCacheSaimo(f);
    if (cache.filmesLetra[letra]) return Promise.resolve(cache.filmesLetra[letra]);
    var url = normalizarBaseSaimo(f.url) + 'filmes-' + encodeURIComponent(letra) + '.txt';
    return buscarTextoSaimo(url, true).then(function (txt) {
      var lista = txt ? parseFilmesLetraSaimo(txt, bases) : [];
      cache.filmesLetra[letra] = lista;
      return lista;
    }).catch(function () { return []; });
  }
  function carregarSeriesLetraSaimo(f, letra) {
    var cache = garantirCacheSaimo(f);
    if (cache.seriesLetra[letra]) return Promise.resolve(cache.seriesLetra[letra]);
    var url = normalizarBaseSaimo(f.url) + 'series-' + encodeURIComponent(letra) + '.txt';
    return buscarTextoSaimo(url, true).then(function (txt) {
      var lista = txt ? parseSeriesLetraSaimo(txt) : [];
      cache.seriesLetra[letra] = lista;
      return lista;
    }).catch(function () { return []; });
  }
  function carregarPedacoSaimo(f, letra, pedaco, bases) {
    var cache = garantirCacheSaimo(f);
    var chave = letra + '-' + pedaco;
    if (cache.pedacos[chave]) return Promise.resolve(cache.pedacos[chave]);
    var url = normalizarBaseSaimo(f.url) + 'series-' + encodeURIComponent(letra) + '-' + encodeURIComponent(pedaco) + '.txt';
    return buscarTextoSaimo(url, true).then(function (txt) {
      var blocos = txt ? parsePedacoSerieSaimo(txt, bases) : [];
      cache.pedacos[chave] = blocos;
      return blocos;
    }).catch(function () { return []; });
  }
  function carregarBuscaSaimo(f) {
    var cache = garantirCacheSaimo(f);
    if (cache.busca !== null) return Promise.resolve(cache.busca);
    return buscarTextoSaimo(normalizarBaseSaimo(f.url) + 'busca.txt', true).then(function (txt) {
      var itens = [];
      if (txt) {
        txt.replace(/^\uFEFF/, '').split(/\r?\n/).forEach(function (l) {
          l = l.replace(/\r$/, '');
          if (!l.trim() || l.trim().charAt(0) === '#') return;
          var c = l.split('\t');
          if (c.length < 3) return;
          itens.push({ nome: c[0].trim(), norm: normalizar(c[0]), tipo: c[1].trim().toLowerCase(), letra: c[2].trim().toUpperCase(), ano: (c[3] || '').trim() });
        });
      }
      cache.busca = itens;
      return itens;
    }).catch(function () { cache.busca = []; return []; });
  }
  function carregarFichasSaimo(f) {
    var cache = garantirCacheSaimo(f);
    if (cache.fichas !== null) return Promise.resolve(cache.fichas);
    return buscarTextoSaimo(normalizarBaseSaimo(f.url) + 'fichas.txt', true).then(function (txt) {
      var mapa = {};
      if (txt) {
        txt.replace(/^\uFEFF/, '').split(/\r?\n/).forEach(function (l) {
          l = l.replace(/\r$/, '');
          if (!l.trim() || l.trim().charAt(0) === '#' || /^capa:/i.test(l)) return;
          var c = l.split('\t');
          if (c.length < 3) return;
          var tipo = c[0].trim().toLowerCase(), titulo = c[1].trim(), id = c[2].trim();
          if ((tipo === 'f' || tipo === 's') && titulo && id) mapa[tipo + ':' + id] = titulo;
        });
      }
      cache.fichas = mapa;
      return mapa;
    }).catch(function () { cache.fichas = {}; return {}; });
  }
  function carregarExtraSaimo(f, caminho, bases) {
    var cache = garantirCacheSaimo(f);
    if (cache.extras[caminho] !== undefined) return Promise.resolve(cache.extras[caminho]);
    return buscarTextoSaimo(normalizarBaseSaimo(f.url) + caminho, true).then(function (txt) {
      var blocos = txt ? parsePedacoSerieSaimo(txt, bases) : [];
      cache.extras[caminho] = blocos;
      return blocos;
    }).catch(function () { cache.extras[caminho] = []; return []; });
  }

  function pontuarSaimoItem(item, ano) {
    var p = 0;
    if (ano && item.ano) p += (Math.abs(+item.ano - +ano) <= 1 ? 5 : -10);
    return p;
  }
  function escolherFilmesSaimo(lista, alvos, ano, tituloExato) {
    var encontrados = lista.filter(function (it) {
      if (tituloExato && it.nome === tituloExato) return true;
      return alvos.indexOf(it.norm) > -1;
    }).map(function (it) {
      var p = pontuarSaimoItem(it, ano);
      if (tituloExato && it.nome === tituloExato) p += 20;
      return { it: it, p: p };
    }).filter(function (c) { return c.p > -5; }).sort(function (a, b) { return b.p - a.p; });

    var fontes = [], vistas = {};
    encontrados.forEach(function (c) {
      c.it.fontes.forEach(function (fn) {
        if (vistas[fn.url]) return;
        vistas[fn.url] = true;
        fontes.push({ nome: c.it.nome, url: fn.url, versao: fn.versao, rotulo: fn.rotulo });
      });
    });
    return ordenarFontesSaimo(fontes);
  }
  function buscarFilmeSaimo(f, p, alvos) {
    return carregarIndiceSaimo(f).then(function (idx) {
      var letras = letrasCandidatas([p.titulo, p.original]).filter(function (l) { return idx.letras[l] && idx.letras[l].filmes > 0; });
      return Promise.all(letras.map(function (l) { return carregarFilmesLetraSaimo(f, l, idx.bases); })).then(function (listas) {
        var todos = [].concat.apply([], listas);
        var res = escolherFilmesSaimo(todos, alvos, p.ano, null);
        if (res.length) return res;

        // Fallback 1: busca.txt para achar filmes em outra letra
        return carregarBuscaSaimo(f).then(function (busca) {
          var letrasExtra = [];
          busca.forEach(function (b) {
            if (b.tipo !== 'f') return;
            if (alvos.indexOf(b.norm) > -1 && letras.indexOf(b.letra) === -1 && letrasExtra.indexOf(b.letra) === -1) {
              letrasExtra.push(b.letra);
            }
          });
          if (!letrasExtra.length) return [];
          return Promise.all(letrasExtra.map(function (l) { return carregarFilmesLetraSaimo(f, l, idx.bases); })).then(function (ls) {
            return escolherFilmesSaimo([].concat.apply([], ls), alvos, p.ano, null);
          });
        }).then(function (resBusca) {
          if (resBusca.length || !p.tmdbId) return resBusca;
          // Fallback 2: fichas.txt por TMDB ID (quando disponível)
          return carregarFichasSaimo(f).then(function (fichas) {
            var tituloExato = fichas['f:' + p.tmdbId];
            if (!tituloExato) return [];
            var l = letraDoTitulo(tituloExato);
            return carregarFilmesLetraSaimo(f, l, idx.bases).then(function (lista) {
              return escolherFilmesSaimo(lista, alvos, p.ano, tituloExato);
            });
          });
        });
      });
    });
  }

  function extrairFontesEpisodioBlocos(blocos, serieAlvo, t, e) {
    var candidatas = blocos.filter(function (b) {
      if (serieAlvo.tmdbId && b.tmdbId && String(b.tmdbId) === String(serieAlvo.tmdbId)) return true;
      if (serieAlvo.nomeExato && b.nome === serieAlvo.nomeExato && (!serieAlvo.ano || !b.ano || b.ano === serieAlvo.ano)) return true;
      return serieAlvo.alvos.indexOf(b.norm) > -1 && (!serieAlvo.ano || !b.ano || Math.abs(+b.ano - +serieAlvo.ano) <= 1);
    });
    var fontes = [], vistas = {};
    candidatas.forEach(function (b) {
      b.eps.forEach(function (ep) {
        if (ep.t !== t || ep.e !== e) return;
        ep.fontes.forEach(function (fn) {
          if (vistas[fn.url]) return;
          vistas[fn.url] = true;
          fontes.push({ nome: b.nome + ' T' + t + 'E' + e, url: fn.url, versao: fn.versao, rotulo: fn.rotulo });
        });
      });
    });
    return ordenarFontesSaimo(fontes);
  }
  function buscarEpisodioSaimo(f, p, alvos) {
    var t = +p.temporada, e = +p.episodio;
    return carregarIndiceSaimo(f).then(function (idx) {
      function procurarNasLetras(letras, tituloExato) {
        var validas = letras.filter(function (l) { return idx.letras[l] && idx.letras[l].series > 0; });
        if (!validas.length) return Promise.resolve([]);
        return Promise.all(validas.map(function (l) {
          return carregarSeriesLetraSaimo(f, l).then(function (lista) {
            return lista.map(function (s) { s.letra = l; return s; });
          });
        })).then(function (listas) {
          var todas = [].concat.apply([], listas);
          var candidatas = todas.filter(function (s) {
            if (tituloExato && s.nome === tituloExato) return true;
            return alvos.indexOf(s.norm) > -1;
          }).map(function (s) {
            var pt = pontuarSaimoItem(s, p.ano);
            if (tituloExato && s.nome === tituloExato) pt += 20;
            return { s: s, p: pt };
          }).filter(function (c) { return c.p > -5; }).sort(function (a, b) { return b.p - a.p; }).slice(0, 3);

          if (!candidatas.length) return [];
          return Promise.all(candidatas.map(function (c) {
            return carregarPedacoSaimo(f, c.s.letra, c.s.pedaco, idx.bases).then(function (blocos) {
              return extrairFontesEpisodioBlocos(blocos, { nomeExato: c.s.nome, ano: c.s.ano || p.ano, alvos: alvos, tmdbId: p.tmdbId }, t, e);
            });
          })).then(function (resListas) {
            var juntas = [].concat.apply([], resListas), unicas = [], vistas = {};
            juntas.forEach(function (it) { if (!vistas[it.url]) { vistas[it.url] = true; unicas.push(it); } });
            return ordenarFontesSaimo(unicas);
          });
        });
      }

      var letrasIniciais = letrasCandidatas([p.titulo, p.original]);
      return procurarNasLetras(letrasIniciais, null).then(function (res) {
        if (res.length) return res;
        // Fallback 1: busca.txt
        return carregarBuscaSaimo(f).then(function (busca) {
          var extras = [];
          busca.forEach(function (b) {
            if (b.tipo !== 's') return;
            if (alvos.indexOf(b.norm) > -1 && letrasIniciais.indexOf(b.letra) === -1 && extras.indexOf(b.letra) === -1) extras.push(b.letra);
          });
          return procurarNasLetras(extras, null);
        });
      }).then(function (resBusca) {
        if (resBusca.length || !p.tmdbId) return resBusca;
        // Fallback 2: fichas.txt por TMDB ID
        return carregarFichasSaimo(f).then(function (fichas) {
          var tituloExato = fichas['s:' + p.tmdbId];
          if (!tituloExato) return [];
          return procurarNasLetras([letraDoTitulo(tituloExato)], tituloExato);
        });
      }).then(function (resFichas) {
        if (resFichas.length) return resFichas;
        // Fallback 3: animes e doramas em arquivo próprio (redeflix/links-*.txt)
        return Promise.all([
          carregarExtraSaimo(f, 'redeflix/links-animes.txt', idx.bases),
          carregarExtraSaimo(f, 'redeflix/links-doramas.txt', idx.bases)
        ]).then(function (extras) {
          var blocos = extras[0].concat(extras[1]);
          return extrairFontesEpisodioBlocos(blocos, { nomeExato: null, ano: p.ano, alvos: alvos, tmdbId: p.tmdbId }, t, e);
        });
      });
    });
  }

  // ---------- busca do título (M3U / Xtream) ----------
  function pontuar(it, ano) {
    var n = (it.nome + ' ' + (it.grupo || '')).toLowerCase(), p = 0;
    if (/dublad|dual|\bdub\b|pt-?br|nacional/.test(n)) p += 4;
    if (/1080|fhd/.test(n)) p += 2; else if (/720|\bhd\b/.test(n)) p += 1; else if (/4k|2160|uhd/.test(n)) p += 1;
    var y = it.nome.match(/\b((?:19|20)\d{2})\b/);
    if (ano && y) p += (Math.abs(+y[1] - +ano) <= 1 ? 3 : -10);
    return p;
  }
  function candidatosFilme(itens, alvos, ano) {
    return itens.filter(function (it) { return it.tipo === 'movie' && alvos.indexOf(it.norm) > -1; })
      .map(function (it) { return { it: it, p: pontuar(it, ano) }; })
      .filter(function (c) { return c.p > -5; })
      .sort(function (a, b) { return b.p - a.p; }).map(function (c) { return c.it; });
  }
  function urlsEpisodio(f, itens, alvos, t, e) {
    if (f.tipo === 'm3u') {
      return Promise.resolve(itens.filter(function (it) { return it.tipo === 'ep' && it.t === t && it.e === e && alvos.indexOf(it.serieNorm) > -1; })
        .sort(function (a, b) { return pontuar(b) - pontuar(a); }));
    }
    var series = itens.filter(function (it) { return it.tipo === 'serie' && alvos.indexOf(it.norm) > -1; })
      .sort(function (a, b) { return pontuar(b) - pontuar(a); }).slice(0, 3);
    if (!series.length) return Promise.resolve([]);
    var base = baseXtream(f);
    return Promise.all(series.map(function (s) {
      return buscarJSON(base + '&action=get_series_info&series_id=' + s.serieId).then(function (info) {
        var lista = (info && info.episodes && info.episodes[String(t)]) || [];
        var ep = lista.filter(function (x) { return +x.episode_num === e; })[0];
        return ep ? { nome: s.nome + ' T' + t + 'E' + e, tipo: 'ep',
          url: f.servidor + '/series/' + encodeURIComponent(f.usuario) + '/' + encodeURIComponent(f.senha) + '/' + ep.id + '.' + (ep.container_extension || 'mp4') } : null;
      }).catch(function () { return null; });
    })).then(function (r) { return r.filter(Boolean); });
  }

  // ---------- hls.js sob demanda ----------
  function carregarHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    return new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = HLS_URL;
      s.onload = function () { ok(window.Hls); }; s.onerror = function () { no(new Error('hls')); };
      document.head.appendChild(s);
    });
  }

  // ---------- visual ----------
  var css = document.createElement('style');
  css.textContent = [
    '.icp-linha{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}',
    '.icp-b{flex:1;min-width:105px;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;box-sizing:border-box;border:none;border-radius:11px;padding:12px;font-weight:700;font-size:.95rem;cursor:pointer;background:#272732;color:#fff}',
    '.icp-b.roxo{background:#8b5cf6}',
    '.icp-b.perigo{background:transparent;color:#f87171;border:1px solid rgba(248,113,113,.4)}',
    '#icp-player{position:fixed;inset:0;z-index:3900;background:#000;display:none;flex-direction:column;color:#fff}',
    '#icp-player.aberto{display:flex}',
    '#icp-video{flex:1;min-height:0;width:100%;background:#000;outline:none}',
    '#icp-topo{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;gap:8px;padding:calc(10px + env(safe-area-inset-top)) 12px 28px;background:linear-gradient(#000c,#0000);transition:opacity .25s;z-index:2}',
    '#icp-topo.oculto{opacity:0;pointer-events:none}',
    '#icp-titulo{flex:1;font-weight:700;font-size:1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.icp-ic{background:rgba(255,255,255,.14);border:none;color:#fff;border-radius:999px;min-width:40px;height:40px;padding:0 12px;font-size:.85rem;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap}',
    '.icp-ic svg{width:20px;height:20px;fill:none;stroke:#fff;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
    '#icp-estado{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;z-index:1;pointer-events:none}',
    '#icp-estado.erro{background:#000;pointer-events:auto}',
    '#icp-estado .tx{max-width:420px;line-height:1.5;font-size:.95rem;color:#e2e8f0}',
    '.icp-spin{width:34px;height:34px;border-radius:50%;border:3px solid rgba(255,255,255,.2);border-top-color:#a678ff;animation:icpg 0.9s linear infinite}',
    '@keyframes icpg{to{transform:rotate(360deg)}}',
    '#icp-menu{position:absolute;right:12px;top:calc(64px + env(safe-area-inset-top));background:#14141c;border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:6px;min-width:225px;max-height:60vh;overflow-y:auto;display:none;z-index:3}',
    '#icp-menu.aberto{display:block}',
    '#icp-menu h4{margin:8px 10px 4px;font-size:.72rem;color:#94a3b8;text-transform:uppercase;letter-spacing:.06em}',
    '#icp-menu button{display:block;width:100%;text-align:left;background:none;border:none;color:#fff;padding:10px;border-radius:9px;font-size:.9rem;cursor:pointer}',
    '#icp-menu button.sel{background:rgba(166,120,255,.25)}'
  ].join('\n');
  document.head.appendChild(css);


  // ---------- player em tela cheia ----------
  var pl = document.createElement('div');
  pl.id = 'icp-player';
  pl.innerHTML =
    '<video id="icp-video" controls playsinline webkit-playsinline preload="auto"></video>' +
    '<div id="icp-topo"><button class="icp-ic" id="icp-voltar" aria-label="Fechar"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>' +
    '<div id="icp-titulo"></div>' +
    '<button class="icp-ic" id="icp-faixas" aria-label="Fontes, legenda e áudio" style="display:none">Fontes</button>' +
    '<button class="icp-ic" id="icp-cast" aria-label="Transmitir para a TV" style="display:none"><svg viewBox="0 0 24 24"><path d="M3 8V6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2h-6"/><path d="M3 12a8 8 0 018 8M3 16a4 4 0 014 4"/><circle cx="3.5" cy="19.5" r=".8"/></svg></button>' +
    '<button class="icp-ic" id="icp-tela" aria-label="Tela cheia"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></div>' +
    '<div id="icp-menu"></div><div id="icp-estado"></div>';
  document.body.appendChild(pl);
  var video = pl.querySelector('#icp-video'), topo = pl.querySelector('#icp-topo'), estado = pl.querySelector('#icp-estado'), menu = pl.querySelector('#icp-menu');
  var btnCast = pl.querySelector('#icp-cast'), btnFaixas = pl.querySelector('#icp-faixas');
  var hls = null, urlAtual = '', fila = [], idxFila = 0, idxUltimoOk = -1, tempoUltimoOk = 0, sessao = 0, tentativaId = 0, timerTopo = null, timerTentativa = null;

  var podeCast = !!(video.remote && video.remote.prompt) || !!video.webkitShowPlaybackTargetPicker;
  btnCast.style.display = podeCast ? '' : 'none';

  function mostrarTopo() { topo.classList.remove('oculto'); clearTimeout(timerTopo); if (!video.paused) timerTopo = setTimeout(function () { topo.classList.add('oculto'); menu.classList.remove('aberto'); }, 3500); }
  ['mousemove', 'touchstart', 'click'].forEach(function (ev) { pl.addEventListener(ev, mostrarTopo, { passive: true }); });
  video.addEventListener('pause', function () { topo.classList.remove('oculto'); salvarPosicao(); });
  var ultimoSalvar = 0;
  video.addEventListener('timeupdate', function () { var agora = Date.now(); if (agora - ultimoSalvar > 5000) { ultimoSalvar = agora; salvarPosicao(); } });
  video.addEventListener('ended', salvarPosicao);
  video.addEventListener('play', mostrarTopo);

  function status(texto, carregandoIcone) { estado.className = ''; estado.style.display = 'flex'; estado.innerHTML = (carregandoIcone ? '<div class="icp-spin"></div>' : '') + '<div class="tx">' + esc(texto) + '</div>'; }
  function falha(texto, acoes, extras) {
    estado.className = 'erro'; estado.style.display = 'flex';
    estado.innerHTML = '<div class="tx">' + esc(texto) + '</div><div class="icp-linha" style="width:100%;max-width:380px">' + (acoes || '') + '<button class="icp-b" id="icp-e-fechar">Fechar</button></div>';
    estado.querySelector('#icp-e-fechar').onclick = fechar;
    var v = estado.querySelector('#icp-e-voltar'); if (v && extras && extras.voltar) v.onclick = extras.voltar;
    if (fila.length > 1) montarMenu();
    topo.classList.remove('oculto');
  }
  function limparVideo() {
    clearTimeout(timerTentativa); timerTentativa = null;
    video.onerror = null; video.onplaying = null; video.oncanplay = null; video.onloadedmetadata = null;
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    try { video.pause(); } catch (e) {} video.removeAttribute('src'); try { video.load(); } catch (e) {}
    btnFaixas.style.display = 'none'; menu.classList.remove('aberto');
  }
  function fechar() {
    salvarPosicao(); atual = null;
    sessao++; tentativaId++; limparVideo(); fila = []; idxUltimoOk = -1; tempoUltimoOk = 0; pl.classList.remove('aberto'); estado.style.display = 'none';
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
    try { screen.orientation && screen.orientation.unlock && screen.orientation.unlock(); } catch (e) {}
    document.body.style.overflow = '';
  }
  pl.querySelector('#icp-voltar').onclick = fechar;
  window.addEventListener('popstate', function () { if (pl.classList.contains('aberto')) fechar(); });

  pl.querySelector('#icp-tela').onclick = function () {
    if (video.webkitEnterFullscreen && !pl.requestFullscreen) { video.webkitEnterFullscreen(); return; } // iPhone
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    (pl.requestFullscreen || pl.webkitRequestFullscreen).call(pl).then(function () {
      try { screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(function () {}); } catch (e) {}
    }).catch(function () { if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); });
  };

  btnCast.onclick = function () {
    var url = urlAtual;
    function perguntar() {
      if (video.webkitShowPlaybackTargetPicker) { video.webkitShowPlaybackTargetPicker(); return; }
      video.remote.prompt().catch(function (e) {
        if (e && e.name === 'NotFoundError') status('Nenhuma TV ou aparelho de transmissão foi encontrado nesta rede.', false);
        else if (e && e.name !== 'NotAllowedError') status('Este vídeo não pôde ser transmitido. Tente espelhar a tela do celular para a TV.', false);
        setTimeout(function () { if (!video.error) estado.style.display = 'none'; }, 3500);
      });
    }
    // O Chrome não transmite vídeo montado pelo hls.js: volta para o link direto antes de transmitir.
    if (hls && video.canPlayType('application/vnd.apple.mpegurl')) { var t = video.currentTime; limparVideo(); video.src = url; video.currentTime = t; video.play().catch(function () {}); }
    perguntar();
  };

  // versões/fontes, áudio e legenda
  function montarMenu() {
    var h = '', tt = [].slice.call(video.textTracks || []).filter(function (t) { return t.kind === 'subtitles' || t.kind === 'captions'; });
    var hl = hls && hls.subtitleTracks && hls.subtitleTracks.length ? hls.subtitleTracks : null;
    var au = hls && hls.audioTracks && hls.audioTracks.length > 1 ? hls.audioTracks : null;
    var temFontes = fila.length > 1;
    var temLegOuAudio = !!(tt.length || hl || au);
    if (!temLegOuAudio && !temFontes) { btnFaixas.style.display = 'none'; return; }
    btnFaixas.style.display = '';
    btnFaixas.textContent = temFontes ? (temLegOuAudio ? 'Fontes · CC' : 'Fontes') : 'CC';
    if (temFontes) {
      h += '<h4>Versão / Fonte</h4>';
      fila.forEach(function (it, i) {
        var label = it.rotulo || it.nome || ('Opção ' + (i + 1));
        if (ehHttpInseguro(it.url)) label += dominioFalhouHttps(it.url) ? ' · fora (http)' : ' · http';
        h += '<button data-src="' + i + '" class="' + (i === idxFila ? 'sel' : '') + '">' + esc(label) + '</button>';
      });
    }
    if (au) { h += '<h4>Áudio</h4>'; au.forEach(function (a, i) { h += '<button data-au="' + i + '" class="' + (hls.audioTrack === i ? 'sel' : '') + '">' + esc(a.name || a.lang || 'Faixa ' + (i + 1)) + '</button>'; }); }
    if (hl || tt.length) {
      h += '<h4>Legenda</h4><button data-leg="-1">Desligada</button>';
      if (hl) hl.forEach(function (s, i) { h += '<button data-leg="h' + i + '" class="' + (hls.subtitleTrack === i ? 'sel' : '') + '">' + esc(s.name || s.lang || 'Legenda ' + (i + 1)) + '</button>'; });
      else tt.forEach(function (t, i) { h += '<button data-leg="t' + i + '" class="' + (t.mode === 'showing' ? 'sel' : '') + '">' + esc(t.label || t.language || 'Legenda ' + (i + 1)) + '</button>'; });
    }
    menu.innerHTML = h;
    menu.querySelectorAll('[data-src]').forEach(function (b) {
      b.onclick = function () {
        var novoIdx = +b.dataset.src;
        menu.classList.remove('aberto');
        if (novoIdx === idxFila) return;
        var tempo = (idxUltimoOk === idxFila && video.currentTime > 0) ? video.currentTime : tempoUltimoOk;
        if (idxUltimoOk === idxFila && video.currentTime > 0) tempoUltimoOk = video.currentTime;
        tocar(fila, novoIdx, sessao, tempo, false, true);
      };
    });
    menu.querySelectorAll('[data-au]').forEach(function (b) { b.onclick = function () { hls.audioTrack = +b.dataset.au; montarMenu(); }; });
    menu.querySelectorAll('[data-leg]').forEach(function (b) {
      b.onclick = function () {
        var v = b.dataset.leg;
        if (v === '-1') { if (hls) hls.subtitleTrack = -1; tt.forEach(function (t) { t.mode = 'disabled'; }); }
        else if (v[0] === 'h') { hls.subtitleTrack = +v.slice(1); hls.subtitleDisplay = true; }
        else tt.forEach(function (t, i) { t.mode = (i === +v.slice(1)) ? 'showing' : 'disabled'; });
        montarMenu();
      };
    });
  }
  btnFaixas.onclick = function () { montarMenu(); menu.classList.toggle('aberto'); };
  if (video.textTracks && video.textTracks.addEventListener) video.textTracks.addEventListener('addtrack', montarMenu);

  // reprodução com upgrade http->https, memória de domínios sem https e retorno à opção anterior
  function tocar(lista, i, minhaSessao, tempoInicial, teveBloqueioHttp, escolhaManual) {
    if (minhaSessao !== sessao) return;
    if (i >= lista.length) {
      limparVideo();
      var primeiraHttp = null;
      for (var k = 0; k < lista.length; k++) {
        if (ehHttpInseguro(lista[k].url)) { primeiraHttp = lista[k].url; break; }
      }
      var acoesFim = primeiraHttp ? '<a class="icp-b icp-abrir-fora" href="' + esc(primeiraHttp) + '" target="_blank" rel="noopener noreferrer">Abrir fora</a>' : '';
      if (teveBloqueioHttp) {
        falha('As opções em http:// não responderam em https://. O navegador bloqueia vídeo http:// dentro do iCine (https://).', acoesFim);
      } else {
        falha('Achei o título na sua fonte, mas ele não tocou. O link pode ter expirado, o servidor estar fora do ar ou o formato (ex.: MKV) não ser aceito neste aparelho.', acoesFim);
      }
      return;
    }

    var item = lista[i];
    var urlOriginal = item.url;
    var jaFalhouHttps = ehHttpInseguro(urlOriginal) && dominioFalhouHttps(urlOriginal);
    // Na troca automática, pula sem esperar timeout domínios que já falharam em https:// neste aparelho
    if (jaFalhouHttps && !escolhaManual) {
      tocar(lista, i + 1, minhaSessao, tempoInicial, true, false);
      return;
    }

    var url = urlOriginal;
    var tentouUpgrade = false;
    if (ehHttpInseguro(urlOriginal)) {
      url = tentarUpgradeHttps(urlOriginal);
      tentouUpgrade = true;
    }
    urlAtual = url;
    idxFila = i;
    var minhaTentativa = ++tentativaId;
    var rot = item.rotulo || ('Opção ' + (i + 1));
    status((i === 0 || escolhaManual ? 'Carregando' : 'Tentando outra versão') + ' (' + rot + (tentouUpgrade ? ' · tentando https' : '') + ')…', true);
    limparVideo();
    if (lista.length > 1) montarMenu();

    var passou = false, pulouTempo = false;
    var falharOuAvancar = function () {
      if (minhaSessao !== sessao || minhaTentativa !== tentativaId || passou) return;
      passou = true;
      clearTimeout(timerTentativa); timerTentativa = null;
      if (tentouUpgrade) marcarDominioSemHttps(urlOriginal);
      if (escolhaManual) {
        limparVideo();
        var acoes = '', extras = {};
        if (idxUltimoOk >= 0 && idxUltimoOk !== i && lista[idxUltimoOk]) {
          var rotAnt = lista[idxUltimoOk].rotulo || 'anterior';
          acoes += '<button class="icp-b roxo" id="icp-e-voltar">Voltar para ' + esc(rotAnt) + '</button>';
          extras.voltar = function () { tocar(lista, idxUltimoOk, sessao, tempoUltimoOk, false, true); };
        }
        if (tentouUpgrade && /^https?:\/\//i.test(urlOriginal)) {
          acoes += '<a class="icp-b icp-abrir-fora" href="' + esc(urlOriginal) + '" target="_blank" rel="noopener noreferrer">Abrir fora</a>';
        }
        var dom = hostSeguro(urlOriginal);
        var msg = tentouUpgrade
          ? 'A opção “' + rot + '”' + (dom ? ' (' + dom + ')' : '') + ' veio em http:// e não respondeu em https://. O navegador bloqueia vídeo http:// dentro do iCine (https://).'
          : 'A opção “' + rot + '”' + (dom ? ' (' + dom + ')' : '') + ' não tocou. O link pode estar fora do ar, expirado ou num formato não aceito neste aparelho.';
        falha(msg, acoes, extras);
        return;
      }
      tocar(lista, i + 1, minhaSessao, tempoInicial, teveBloqueioHttp || tentouUpgrade, false);
    };
    var aplicarTempo = function () {
      if (pulouTempo || !tempoInicial || tempoInicial < 2 || video.readyState < 1) return;
      pulouTempo = true;
      try { video.currentTime = tempoInicial; } catch (e) {}
    };
    var comeco = function () {
      if (minhaSessao !== sessao || minhaTentativa !== tentativaId) return;
      passou = true;
      clearTimeout(timerTentativa); timerTentativa = null;
      if (tentouUpgrade) desmarcarDominioSemHttps(urlOriginal);
      idxUltimoOk = i;
      estado.style.display = 'none';
      mostrarTopo();
      montarMenu();
    };
    video.onerror = function () {
      if (minhaSessao !== sessao || minhaTentativa !== tentativaId) return;
      if (!passou) falharOuAvancar();
      else if (video.error) falha('A reprodução parou por um erro (a fonte pode ter caído). Tente de novo.');
    };
    video.onloadedmetadata = aplicarTempo;
    video.onplaying = comeco;
    video.oncanplay = function () {
      if (minhaSessao !== sessao || minhaTentativa !== tentativaId) return;
      aplicarTempo();
      video.play().catch(function () {});
    };
    var ehHls = /\.m3u8($|\?)/i.test(url);
    var nativo = video.canPlayType('application/vnd.apple.mpegurl');
    if (ehHls && !nativo) {
      carregarHls().then(function (Hls) {
        if (minhaSessao !== sessao || minhaTentativa !== tentativaId) return;
        if (!Hls.isSupported()) { falharOuAvancar(); return; }
        hls = new Hls({ enableWebVTT: true, enableCEA708Captions: true });
        hls.on(Hls.Events.ERROR, function (ev, d) {
          if (minhaSessao !== sessao || minhaTentativa !== tentativaId) return;
          if (d && d.fatal && !passou) falharOuAvancar();
          else if (d && d.fatal) falha('A reprodução parou por um erro (a fonte pode ter caído). Tente de novo.');
        });
        hls.on(Hls.Events.MANIFEST_PARSED, function () {
          if (minhaSessao !== sessao || minhaTentativa !== tentativaId) return;
          aplicarTempo();
          video.play().catch(function () {});
        });
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, montarMenu);
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, montarMenu);
        hls.loadSource(url);
        hls.attachMedia(video);
      }).catch(function () {
        if (minhaSessao !== sessao || minhaTentativa !== tentativaId) return;
        falha('Não consegui carregar o motor de vídeo (hls.js). Confira sua internet.');
      });
    } else {
      video.src = url;
      video.play().catch(function () {});
    }
    var limiteMs = tentouUpgrade ? (jaFalhouHttps ? 4500 : 10000) : 25000;
    timerTentativa = setTimeout(function () {
      if (!passou && minhaSessao === sessao && minhaTentativa === tentativaId && !video.error) falharOuAvancar();
    }, limiteMs);
  }

  function abrirPlayer(titulo) {
    sessao++; tentativaId++; fila = []; idxUltimoOk = -1; tempoUltimoOk = 0;
    pl.querySelector('#icp-titulo').textContent = titulo;
    pl.classList.add('aberto');
    document.body.style.overflow = 'hidden';
    limparVideo();
    topo.classList.remove('oculto');
    return sessao;
  }

  // Descobre o código IMDb pelo TMDB quando quem chamou não mandou (ex.: "continuar assistindo").
  function resolverImdb(p) {
    if (p.imdbId || !p.tmdbId || typeof TMDB_KEY === 'undefined' || typeof URL_BASE === 'undefined') return Promise.resolve();
    return fetch(URL_BASE + '/' + (p.serie ? 'tv' : 'movie') + '/' + encodeURIComponent(p.tmdbId) + '/external_ids?api_key=' + TMDB_KEY)
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.imdb_id) { p.imdbId = d.imdb_id; if (atual) atual.imdbId = d.imdb_id; } })
      .catch(function () {});
  }

  function buscarAddon(f, p) {
    if (!p.imdbId) return Promise.reject(erroFonte('Não encontrei o código IMDb deste título para consultar a fonte.'));
    var base = f.url.replace(/\/manifest\.json.*$/, '').replace(/\/+$/, '');
    var id = p.serie ? p.imdbId + ':' + p.temporada + ':' + p.episodio : p.imdbId;
    return buscarJSON(base + '/stream/' + (p.serie ? 'series' : 'movie') + '/' + encodeURIComponent(id).replace(/%3A/gi, ':') + '.json').catch(function (e) {
      if (e && e.causa === 404) return { streams: [] }; // a fonte não tem este título
      throw e;
    }).then(function (d) {
      return ((d && d.streams) || []).filter(function (x) { return x.url; }).map(function (x) {
        return { nome: x.title || x.name || 'Fonte', url: x.url };
      });
    });
  }
  // ---------- ponto de entrada ----------
  function assistir(p) {
    atual = { chave: chaveProgresso(p), titulo: p.titulo, original: p.original || '', ano: p.ano || '', tmdbId: p.tmdbId, imdbId: p.imdbId || null, serie: !!p.serie, temporada: p.temporada || null, episodio: p.episodio || null, capa: p.capa || '' };
    var rotulo = p.serie ? (p.titulo + ' · T' + p.temporada + ' E' + p.episodio) : p.titulo;
    var s = abrirPlayer(rotulo);
    status('Procurando “' + p.titulo + '” na sua fonte…', true);
    var alvos = [normalizar(p.titulo), normalizar(p.original)].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    var buscaPromise;
    if (fonte.tipo === 'saimo') {
      buscaPromise = p.serie ? buscarEpisodioSaimo(fonte, p, alvos) : buscarFilmeSaimo(fonte, p, alvos);
    } else if (fonte.tipo === 'addon') {
      buscaPromise = resolverImdb(p).then(function () { return buscarAddon(fonte, p); });
    } else {
      buscaPromise = carregarCatalogo(fonte).then(function (itens) {
        if (s !== sessao) return;
        if (p.serie) return urlsEpisodio(fonte, itens, alvos, +p.temporada, +p.episodio);
        return candidatosFilme(itens, alvos, p.ano);
      });
    }
    buscaPromise.then(function (lista) {
      if (s !== sessao || lista === undefined) return;
      if (!lista.length) {
        falha('Não encontrei “' + p.titulo + '”' + (p.serie ? ' (T' + p.temporada + ' E' + p.episodio + ')' : '') + ' na sua fonte. Confira se ela tem esse título.',
          '');
        return;
      }
      fila = priorizarPorHttps(lista);
      var salvo = lerProgresso()[atual.chave];
      var tempoInicial = p.tempo || (salvo && !salvo.proximo && salvo.temporada == p.temporada && salvo.episodio == p.episodio ? salvo.tempo : 0);
      tocar(fila, 0, s, tempoInicial || 0, false, false);
    }).catch(function (e) {
      if (s !== sessao) return;
      falha(e && e.amigavel ? e.message : explicarFalha(e, fonte.url || fonte.servidor), '');
    });
  }

  window.icinePlayer = {
    assistir: assistir,
    progresso: function () { return Object.values(lerProgresso()).sort(function (a, b) { return (b.quando || 0) - (a.quando || 0); }); },
    removerProgresso: function (chave) { var m = lerProgresso(); delete m[chave]; gravarProgresso(m); },
    _normalizar: normalizar,
    _parseM3U: parseM3U,
    _parseIndiceSaimo: parseIndiceSaimo
  };
})();
