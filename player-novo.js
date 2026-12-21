/* iCine Player — a fonte de vídeo é SEMPRE do próprio usuário (link M3U ou servidor Xtream).
   O iCine não traz nenhuma lista, servidor ou embed no código. A fonte fica salva só neste
   aparelho (localStorage) e é configurada uma vez, na engrenagem do topo.

   Uso pelo app:  window.icinePlayer.assistir({ titulo, original, ano, serie, temporada, episodio })  */
(function () {
  'use strict';

  var LS_KEY = 'icine_fontes_v1';
  var HLS_URL = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js'; // biblioteca do player (não é fonte de vídeo)

  // ---------- fonte salva ----------
  function lerFonte() {
    try {
      var v = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (Array.isArray(v)) v = v[0] || null; // formato antigo (lista): usa a primeira
      return v && (v.url || v.servidor) ? v : null;
    } catch (e) { return null; }
  }
  function gravarFonte(f) {
    try { if (f) localStorage.setItem(LS_KEY, JSON.stringify(f)); else localStorage.removeItem(LS_KEY); } catch (e) {}
  }
  var fonte = lerFonte();
  var catalogo = null;        // {itens:[...], de: assinatura da fonte}
  var carregando = null;      // promessa em andamento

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

  // ---------- leitura da fonte ----------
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
      if (!r.ok) throw erroFonte('A fonte respondeu com erro ' + r.status + '. Confira o endereço.');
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

  // ---------- busca do título ----------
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
    '#icp-gear{background:none;border:1px solid rgba(255,255,255,.25);border-radius:6px;padding:.3rem .55rem;font-size:.95rem;cursor:pointer;margin-right:8px;color:#fff;line-height:1}',
    '#icp-cfg{position:fixed;inset:0;z-index:3950;background:rgba(0,0,0,.7);display:none;align-items:flex-end;justify-content:center}',
    '#icp-cfg.aberto{display:flex}',
    '.icp-folha{background:#14141c;color:#f1f5f9;width:100%;max-width:560px;max-height:92vh;overflow-y:auto;border-radius:22px 22px 0 0;padding:18px 18px calc(22px + env(safe-area-inset-bottom));box-sizing:border-box}',
    '.icp-folha h3{margin:0 0 4px;font-size:1.1rem}',
    '.icp-folha p,.icp-folha small{color:#94a3b8;font-size:.85rem;line-height:1.5}',
    '.icp-folha label{display:block;font-size:.8rem;color:#94a3b8;margin-top:10px}',
    '.icp-campo{width:100%;box-sizing:border-box;background:#0b0b12;border:1px solid rgba(255,255,255,.12);color:#fff;border-radius:10px;padding:12px;margin-top:5px;font-size:16px}',
    '.icp-linha{display:flex;gap:8px;margin-top:14px}',
    '.icp-b{flex:1;border:none;border-radius:11px;padding:12px;font-weight:700;font-size:.95rem;cursor:pointer;background:#272732;color:#fff}',
    '.icp-b.roxo{background:#8b5cf6}',
    '.icp-b.perigo{background:transparent;color:#f87171;border:1px solid rgba(248,113,113,.4)}',
    '.icp-msg{margin-top:12px;padding:10px 12px;border-radius:10px;font-size:.85rem;line-height:1.45}',
    '.icp-msg.ok{background:rgba(16,185,129,.12);color:#6ee7b7}.icp-msg.erro{background:rgba(248,113,113,.12);color:#fca5a5}.icp-msg.info{background:rgba(255,255,255,.06);color:#cbd5e1}',
    '#icp-player{position:fixed;inset:0;z-index:3900;background:#000;display:none;flex-direction:column;color:#fff}',
    '#icp-player.aberto{display:flex}',
    '#icp-video{flex:1;min-height:0;width:100%;background:#000;outline:none}',
    '#icp-topo{position:absolute;left:0;right:0;top:0;display:flex;align-items:center;gap:8px;padding:calc(10px + env(safe-area-inset-top)) 12px 28px;background:linear-gradient(#000c,#0000);transition:opacity .25s;z-index:2}',
    '#icp-topo.oculto{opacity:0;pointer-events:none}',
    '#icp-titulo{flex:1;font-weight:700;font-size:1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.icp-ic{background:rgba(255,255,255,.14);border:none;color:#fff;border-radius:999px;min-width:40px;height:40px;padding:0 12px;font-size:.85rem;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px}',
    '.icp-ic svg{width:20px;height:20px;fill:none;stroke:#fff;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
    '#icp-estado{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;z-index:1;pointer-events:none}',
    '#icp-estado.erro{background:#000;pointer-events:auto}',
    '#icp-estado .tx{max-width:420px;line-height:1.5;font-size:.95rem;color:#e2e8f0}',
    '.icp-spin{width:34px;height:34px;border-radius:50%;border:3px solid rgba(255,255,255,.2);border-top-color:#a678ff;animation:icpg 0.9s linear infinite}',
    '@keyframes icpg{to{transform:rotate(360deg)}}',
    '#icp-menu{position:absolute;right:12px;top:calc(64px + env(safe-area-inset-top));background:#14141c;border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:6px;min-width:190px;max-height:60vh;overflow-y:auto;display:none;z-index:3}',
    '#icp-menu.aberto{display:block}',
    '#icp-menu h4{margin:8px 10px 4px;font-size:.72rem;color:#94a3b8;text-transform:uppercase;letter-spacing:.06em}',
    '#icp-menu button{display:block;width:100%;text-align:left;background:none;border:none;color:#fff;padding:10px;border-radius:9px;font-size:.9rem;cursor:pointer}',
    '#icp-menu button.sel{background:rgba(166,120,255,.25)}'
  ].join('\n');
  document.head.appendChild(css);

  // ---------- engrenagem (só depois do login) ----------
  var gear = document.createElement('button');
  gear.id = 'icp-gear'; gear.type = 'button'; gear.title = 'Fonte de vídeo'; gear.setAttribute('aria-label', 'Fonte de vídeo'); gear.textContent = '⚙️';
  var btnSair = document.getElementById('btn-sair-acao');
  if (btnSair && btnSair.parentNode) btnSair.parentNode.insertBefore(gear, btnSair);
  function logado() { var l = document.getElementById('tela-login'); return !l || getComputedStyle(l).display === 'none'; }
  function atualizarGear() { gear.style.display = logado() ? '' : 'none'; }
  atualizarGear();
  setInterval(atualizarGear, 700);

  // ---------- tela de configuração ----------
  var cfg = document.createElement('div');
  cfg.id = 'icp-cfg';
  cfg.innerHTML = '<div class="icp-folha" id="icp-folha"></div>';
  document.body.appendChild(cfg);
  var folha = cfg.querySelector('#icp-folha');
  cfg.addEventListener('click', function (e) { if (e.target === cfg) fecharCfg(); });
  function fecharCfg() { cfg.classList.remove('aberto'); }

  function abrirCfg() { cfg.classList.add('aberto'); telaCfg(); }
  function telaCfg(msg) {
    var f = fonte;
    folha.innerHTML =
      '<h3>Fonte de vídeo</h3>' +
      '<p>O iCine é um player: ele não traz nenhuma lista. Conecte a sua fonte uma vez e o botão “Assistir Online” passa a tocar direto. Ela fica salva só neste aparelho.</p>' +
      '<label>Tipo</label><select class="icp-campo" id="icp-tipo"><option value="m3u">Link M3U (.m3u / .m3u8)</option><option value="xtream">Servidor Xtream</option></select>' +
      '<div id="icp-m3u"><label>Link da lista</label><input class="icp-campo" id="icp-url" placeholder="https://exemplo.com/lista.m3u" inputmode="url" autocapitalize="off" autocorrect="off"></div>' +
      '<div id="icp-xt" style="display:none"><label>Endereço do servidor</label><input class="icp-campo" id="icp-srv" placeholder="https://servidor.exemplo.com:porta" inputmode="url" autocapitalize="off" autocorrect="off">' +
      '<label>Usuário</label><input class="icp-campo" id="icp-usr" autocapitalize="off" autocorrect="off"><label>Senha</label><input class="icp-campo" id="icp-pwd" type="password"></div>' +
      (msg ? '<div class="icp-msg ' + msg.t + '">' + esc(msg.m) + '</div>' : (f ? '<div class="icp-msg info">Fonte atual: ' + (f.tipo === 'm3u' ? 'lista M3U' : 'servidor Xtream') + '.</div>' : '')) +
      '<div class="icp-linha"><button class="icp-b roxo" id="icp-salvar">Salvar e testar</button><button class="icp-b" id="icp-fechar-cfg">Fechar</button></div>' +
      (f ? '<div class="icp-linha"><button class="icp-b perigo" id="icp-remover">Remover fonte</button></div>' : '');
    var tipo = folha.querySelector('#icp-tipo');
    function mostrar() { folha.querySelector('#icp-m3u').style.display = tipo.value === 'm3u' ? '' : 'none'; folha.querySelector('#icp-xt').style.display = tipo.value === 'xtream' ? '' : 'none'; }
    if (f) { tipo.value = f.tipo; folha.querySelector('#icp-url').value = f.url || ''; folha.querySelector('#icp-srv').value = f.servidor || ''; folha.querySelector('#icp-usr').value = f.usuario || ''; folha.querySelector('#icp-pwd').value = f.senha || ''; }
    mostrar(); tipo.onchange = mostrar;
    folha.querySelector('#icp-fechar-cfg').onclick = fecharCfg;
    var rem = folha.querySelector('#icp-remover');
    if (rem) rem.onclick = function () { if (!confirm('Remover a fonte deste aparelho?')) return; fonte = null; catalogo = null; gravarFonte(null); telaCfg({ t: 'info', m: 'Fonte removida.' }); };
    folha.querySelector('#icp-salvar').onclick = function () {
      var nova = { tipo: tipo.value };
      if (nova.tipo === 'm3u') nova.url = folha.querySelector('#icp-url').value.trim();
      else { nova.servidor = folha.querySelector('#icp-srv').value.trim().replace(/\/+$/, ''); nova.usuario = folha.querySelector('#icp-usr').value.trim(); nova.senha = folha.querySelector('#icp-pwd').value; }
      var end = nova.url || nova.servidor;
      if (!end || !/^https?:\/\//i.test(end)) { telaCfg({ t: 'erro', m: 'Digite o endereço completo, começando com https:// (ou http://).' }); return; }
      if (nova.tipo === 'xtream' && (!nova.usuario || !nova.senha)) { telaCfg({ t: 'erro', m: 'Preencha usuário e senha do servidor.' }); return; }
      var btn = folha.querySelector('#icp-salvar'); btn.disabled = true; btn.textContent = 'Testando…';
      catalogo = null; carregando = null;
      carregarCatalogo(nova).then(function (itens) {
        var filmes = itens.filter(function (i) { return i.tipo === 'movie'; }).length;
        var series = itens.filter(function (i) { return i.tipo === 'serie'; }).length + new Set(itens.filter(function (i) { return i.tipo === 'ep'; }).map(function (i) { return i.serieNorm; })).size;
        if (!filmes && !series) { telaCfg({ t: 'erro', m: 'A fonte respondeu, mas não achei filmes nem séries nela (só canais ao vivo?).' }); return; }
        fonte = nova; gravarFonte(nova); telaCfg({ t: 'ok', m: 'Fonte conectada: ' + filmes + (filmes === 1 ? ' filme' : ' filmes') + ' e ' + series + (series === 1 ? ' série' : ' séries') + ' encontrados. Pronto — é só usar o “Assistir Online”.' });
      }).catch(function (e) { telaCfg({ t: 'erro', m: e.message }); });
    };
  }
  gear.onclick = abrirCfg;

  // ---------- player em tela cheia ----------
  var pl = document.createElement('div');
  pl.id = 'icp-player';
  pl.innerHTML =
    '<video id="icp-video" controls playsinline webkit-playsinline preload="auto"></video>' +
    '<div id="icp-topo"><button class="icp-ic" id="icp-voltar" aria-label="Fechar"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>' +
    '<div id="icp-titulo"></div>' +
    '<button class="icp-ic" id="icp-faixas" aria-label="Legenda e áudio" style="display:none">CC</button>' +
    '<button class="icp-ic" id="icp-cast" aria-label="Transmitir para a TV" style="display:none"><svg viewBox="0 0 24 24"><path d="M3 8V6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2h-6"/><path d="M3 12a8 8 0 018 8M3 16a4 4 0 014 4"/><circle cx="3.5" cy="19.5" r=".8"/></svg></button>' +
    '<button class="icp-ic" id="icp-tela" aria-label="Tela cheia"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></div>' +
    '<div id="icp-menu"></div><div id="icp-estado"></div>';
  document.body.appendChild(pl);
  var video = pl.querySelector('#icp-video'), topo = pl.querySelector('#icp-topo'), estado = pl.querySelector('#icp-estado'), menu = pl.querySelector('#icp-menu');
  var btnCast = pl.querySelector('#icp-cast'), btnFaixas = pl.querySelector('#icp-faixas');
  var hls = null, urlAtual = '', fila = [], idxFila = 0, sessao = 0, timerTopo = null;

  var podeCast = !!(video.remote && video.remote.prompt) || !!video.webkitShowPlaybackTargetPicker;
  btnCast.style.display = podeCast ? '' : 'none';

  function mostrarTopo() { topo.classList.remove('oculto'); clearTimeout(timerTopo); if (!video.paused) timerTopo = setTimeout(function () { topo.classList.add('oculto'); menu.classList.remove('aberto'); }, 3500); }
  ['mousemove', 'touchstart', 'click'].forEach(function (ev) { pl.addEventListener(ev, mostrarTopo, { passive: true }); });
  video.addEventListener('pause', function () { topo.classList.remove('oculto'); });
  video.addEventListener('play', mostrarTopo);

  function status(texto, carregandoIcone) { estado.className = ''; estado.style.display = 'flex'; estado.innerHTML = (carregandoIcone ? '<div class="icp-spin"></div>' : '') + '<div class="tx">' + esc(texto) + '</div>'; }
  function falha(texto, acoes) {
    estado.className = 'erro'; estado.style.display = 'flex';
    estado.innerHTML = '<div class="tx">' + esc(texto) + '</div><div class="icp-linha" style="width:100%;max-width:320px">' + (acoes || '') + '<button class="icp-b" id="icp-e-fechar">Fechar</button></div>';
    estado.querySelector('#icp-e-fechar').onclick = fechar;
    var c = estado.querySelector('#icp-e-cfg'); if (c) c.onclick = function () { fechar(); abrirCfg(); };
    topo.classList.remove('oculto');
  }
  function limparVideo() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    try { video.pause(); } catch (e) {} video.removeAttribute('src'); try { video.load(); } catch (e) {}
    btnFaixas.style.display = 'none'; menu.classList.remove('aberto');
  }
  function fechar() {
    sessao++; limparVideo(); pl.classList.remove('aberto'); estado.style.display = 'none';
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

  // legenda e áudio
  function montarMenu() {
    var h = '', tt = [].slice.call(video.textTracks || []).filter(function (t) { return t.kind === 'subtitles' || t.kind === 'captions'; });
    var hl = hls && hls.subtitleTracks && hls.subtitleTracks.length ? hls.subtitleTracks : null;
    var au = hls && hls.audioTracks && hls.audioTracks.length > 1 ? hls.audioTracks : null;
    if (!tt.length && !hl && !au) { btnFaixas.style.display = 'none'; return; }
    btnFaixas.style.display = '';
    if (au) { h += '<h4>Áudio</h4>'; au.forEach(function (a, i) { h += '<button data-au="' + i + '" class="' + (hls.audioTrack === i ? 'sel' : '') + '">' + esc(a.name || a.lang || 'Faixa ' + (i + 1)) + '</button>'; }); }
    h += '<h4>Legenda</h4><button data-leg="-1">Desligada</button>';
    if (hl) hl.forEach(function (s, i) { h += '<button data-leg="h' + i + '" class="' + (hls.subtitleTrack === i ? 'sel' : '') + '">' + esc(s.name || s.lang || 'Legenda ' + (i + 1)) + '</button>'; });
    else tt.forEach(function (t, i) { h += '<button data-leg="t' + i + '" class="' + (t.mode === 'showing' ? 'sel' : '') + '">' + esc(t.label || t.language || 'Legenda ' + (i + 1)) + '</button>'; });
    menu.innerHTML = h;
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

  // reprodução com tentativa de outras versões
  function tocar(lista, i, minhaSessao) {
    if (minhaSessao !== sessao) return;
    if (i >= lista.length) { falha('Achei o título na sua fonte, mas ele não tocou. O link pode ter expirado, o servidor estar fora do ar ou o formato (ex.: MKV) não ser aceito neste aparelho.'); return; }
    var url = lista[i].url; urlAtual = url; idxFila = i;
    if (/^http:\/\//i.test(url) && location.protocol === 'https:') { falha('O vídeo da sua fonte usa http:// e o iCine abre em https://. O navegador bloqueia essa mistura. Peça ao provedor um endereço https://.'); return; }
    status(i === 0 ? 'Carregando…' : 'Tentando outra versão…', true);
    limparVideo();
    var passou = false;
    var proximo = function () { if (minhaSessao !== sessao || passou) return; passou = true; tocar(lista, i + 1, minhaSessao); };
    var comeco = function () { if (minhaSessao !== sessao) return; passou = true; estado.style.display = 'none'; mostrarTopo(); montarMenu(); };
    video.onerror = function () { if (minhaSessao !== sessao) return; if (!passou) proximo(); else if (video.error) falha('A reprodução parou por um erro (a fonte pode ter caído). Tente de novo.'); };
    video.onplaying = comeco; video.oncanplay = function () { video.play().catch(function () {}); };
    var ehHls = /\.m3u8($|\?)/i.test(url);
    var nativo = video.canPlayType('application/vnd.apple.mpegurl');
    if (ehHls && !nativo) {
      carregarHls().then(function (Hls) {
        if (minhaSessao !== sessao) return;
        if (!Hls.isSupported()) { proximo(); return; }
        hls = new Hls({ enableWebVTT: true, enableCEA708Captions: true });
        hls.on(Hls.Events.ERROR, function (ev, d) { if (d && d.fatal && !passou) proximo(); else if (d && d.fatal) falha('A reprodução parou por um erro (a fonte pode ter caído). Tente de novo.'); });
        hls.on(Hls.Events.MANIFEST_PARSED, function () { video.play().catch(function () {}); });
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, montarMenu); hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, montarMenu);
        hls.loadSource(url); hls.attachMedia(video);
      }).catch(function () { falha('Não consegui carregar o motor de vídeo (hls.js). Confira sua internet.'); });
    } else { video.src = url; video.play().catch(function () {}); }
    setTimeout(function () { if (!passou && minhaSessao === sessao && !video.error) proximo(); }, 25000); // fonte que não responde
  }

  function abrirPlayer(titulo) {
    sessao++; pl.querySelector('#icp-titulo').textContent = titulo; pl.classList.add('aberto'); document.body.style.overflow = 'hidden';
    limparVideo(); topo.classList.remove('oculto'); return sessao;
  }

  // ---------- ponto de entrada ----------
  function assistir(p) {
    var rotulo = p.serie ? (p.titulo + ' · T' + p.temporada + ' E' + p.episodio) : p.titulo;
    var s = abrirPlayer(rotulo);
    if (!fonte) {
      falha('Nenhuma fonte de vídeo configurada. Conecte a sua fonte uma vez (ícone ⚙️ no topo) e o “Assistir Online” passa a tocar direto.',
        '<button class="icp-b roxo" id="icp-e-cfg">Configurar agora</button>');
      return;
    }
    status('Procurando “' + p.titulo + '” na sua fonte…', true);
    var alvos = [normalizar(p.titulo), normalizar(p.original)].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    carregarCatalogo(fonte).then(function (itens) {
      if (s !== sessao) return;
      if (p.serie) return urlsEpisodio(fonte, itens, alvos, +p.temporada, +p.episodio);
      return candidatosFilme(itens, alvos, p.ano);
    }).then(function (lista) {
      if (s !== sessao || lista === undefined) return;
      if (!lista.length) {
        falha('Não encontrei “' + p.titulo + '”' + (p.serie ? ' (T' + p.temporada + ' E' + p.episodio + ')' : '') + ' na sua fonte. Confira se ela tem esse título.',
          '<button class="icp-b" id="icp-e-cfg">Ver minha fonte</button>');
        return;
      }
      fila = lista; tocar(lista, 0, s);
    }).catch(function (e) {
      if (s !== sessao) return;
      falha(e && e.amigavel ? e.message : explicarFalha(e, fonte.url || fonte.servidor), '<button class="icp-b" id="icp-e-cfg">Ver minha fonte</button>');
    });
  }

  window.icinePlayer = { assistir: assistir, configurar: abrirCfg, _normalizar: normalizar, _parseM3U: parseM3U };
})();
