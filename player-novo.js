/* iCine Player — fontes do próprio usuário (M3U ou Xtream).
   O iCine não embute nenhuma lista: cada pessoa conecta a sua fonte,
   que fica salva só no aparelho dela (localStorage). */
(function () {
  'use strict';
  var LS_KEY = 'icine_fontes_v1';
  var fontes = [];
  try { fontes = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch (e) { fontes = []; }
  var itens = [];        // {nome, logo, grupo, url, tipo}
  var hls = null;

  var css = document.createElement('style');
  css.textContent = [
    '#icp-fab{position:fixed;left:14px;bottom:92px;z-index:4000;background:linear-gradient(135deg,#8b5cf6,#ec4899);color:#fff;border:none;border-radius:999px;padding:12px 18px;font-weight:800;font-size:.9rem;box-shadow:0 8px 24px rgba(139,92,246,.5);cursor:pointer}',
    '#icp-modal{position:fixed;inset:0;z-index:4100;background:#0b0b12;color:#f1f5f9;display:none;flex-direction:column}',
    '#icp-modal.aberto{display:flex}',
    '.icp-top{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid rgba(255,255,255,.08)}',
    '.icp-top h2{font-size:1.05rem;margin:0;flex:1}',
    '.icp-btn{background:#272732;color:#fff;border:none;border-radius:10px;padding:9px 14px;font-weight:700;cursor:pointer}',
    '.icp-btn.roxo{background:#8b5cf6}',
    '.icp-corpo{flex:1;overflow-y:auto;padding:16px}',
    '.icp-campo{width:100%;box-sizing:border-box;background:#17171f;border:1px solid rgba(255,255,255,.12);color:#fff;border-radius:10px;padding:12px;margin:6px 0 12px;font-size:.95rem}',
    '.icp-grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px}',
    '.icp-card{background:#17171f;border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:10px;cursor:pointer;text-align:left;color:#f1f5f9}',
    '.icp-card img{width:100%;height:80px;object-fit:contain;border-radius:8px;background:#0b0b12}',
    '.icp-card span{display:block;margin-top:8px;font-size:.8rem;font-weight:700;line-height:1.25}',
    '.icp-card small{color:#94a3b8;font-size:.7rem}',
    '#icp-video-wrap{background:#000;display:none}',
    '#icp-video{width:100%;max-height:56vh;background:#000}',
    '.icp-aviso{color:#94a3b8;font-size:.85rem;line-height:1.5}',
    '.icp-fonte{display:flex;justify-content:space-between;align-items:center;background:#17171f;border-radius:12px;padding:12px;margin-bottom:10px}'
  ].join('\n');
  document.head.appendChild(css);

  var fab = document.createElement('button');
  fab.id = 'icp-fab'; fab.textContent = '▶ Minhas fontes';
  document.body.appendChild(fab);

  var modal = document.createElement('div');
  modal.id = 'icp-modal';
  modal.innerHTML =
    '<div class="icp-top"><h2>▶ Minhas fontes</h2>' +
    '<button class="icp-btn" id="icp-add">+ Fonte</button>' +
    '<button class="icp-btn" id="icp-fechar">✕</button></div>' +
    '<div id="icp-video-wrap"><video id="icp-video" controls playsinline></video>' +
    '<div style="display:flex;gap:8px;padding:10px 16px"><strong id="icp-titulo" style="flex:1"></strong>' +
    '<button class="icp-btn roxo" id="icp-cast">📺 Transmitir</button></div></div>' +
    '<div class="icp-corpo" id="icp-corpo"></div>';
  document.body.appendChild(modal);

  var corpo = modal.querySelector('#icp-corpo');
  var video = modal.querySelector('#icp-video');

  function salvar() { try { localStorage.setItem(LS_KEY, JSON.stringify(fontes)); } catch (e) {} }
  function esc(s) { return String(s || '').replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }

  function telaFontes() {
    if (!fontes.length) {
      corpo.innerHTML = '<p class="icp-aviso">O iCine é um player: ele não traz lista nenhuma embutida. ' +
        'Conecte a sua fonte uma vez — um link <b>M3U</b> ou um servidor <b>Xtream</b> (endereço, usuário e senha) — ' +
        'e ela fica salva só neste aparelho.</p>' +
        '<button class="icp-btn roxo" id="icp-add2">Adicionar minha fonte</button>';
      corpo.querySelector('#icp-add2').onclick = telaAdicionar;
      return;
    }
    corpo.innerHTML = fontes.map(function (f, i) {
      return '<div class="icp-fonte"><div><strong>' + esc(f.nome) + '</strong><br><small style="color:#94a3b8">' +
        (f.tipo === 'm3u' ? 'Lista M3U' : 'Servidor Xtream') + '</small></div>' +
        '<div><button class="icp-btn roxo" data-abrir="' + i + '">Abrir</button> ' +
        '<button class="icp-btn" data-excluir="' + i + '">Excluir</button></div></div>';
    }).join('');
    corpo.querySelectorAll('[data-abrir]').forEach(function (b) { b.onclick = function () { carregarFonte(fontes[+b.dataset.abrir]); }; });
    corpo.querySelectorAll('[data-excluir]').forEach(function (b) {
      b.onclick = function () { fontes.splice(+b.dataset.excluir, 1); salvar(); telaFontes(); };
    });
  }

  function telaAdicionar() {
    corpo.innerHTML =
      '<h3>Adicionar fonte</h3>' +
      '<label>Nome</label><input class="icp-campo" id="f-nome" placeholder="Minha lista">' +
      '<label>Tipo</label><select class="icp-campo" id="f-tipo"><option value="m3u">Link M3U</option>' +
      '<option value="xtream">Servidor Xtream</option></select>' +
      '<div id="f-m3u"><label>Link da lista (.m3u / .m3u8)</label>' +
      '<input class="icp-campo" id="f-url" placeholder="https://exemplo.com/lista.m3u"></div>' +
      '<div id="f-xt" style="display:none"><label>Endereço do servidor</label>' +
      '<input class="icp-campo" id="f-servidor" placeholder="https://servidor.exemplo.com">' +
      '<label>Usuário</label><input class="icp-campo" id="f-usuario">' +
      '<label>Senha</label><input class="icp-campo" id="f-senha" type="password"></div>' +
      '<button class="icp-btn roxo" id="f-salvar">Salvar fonte</button> ' +
      '<button class="icp-btn" id="f-voltar">Voltar</button>' +
      '<p class="icp-aviso">A fonte fica salva só neste aparelho. O iCine não envia nem compartilha a sua lista.</p>';
    var tipo = corpo.querySelector('#f-tipo');
    tipo.onchange = function () {
      corpo.querySelector('#f-m3u').style.display = tipo.value === 'm3u' ? '' : 'none';
      corpo.querySelector('#f-xt').style.display = tipo.value === 'xtream' ? '' : 'none';
    };
    corpo.querySelector('#f-voltar').onclick = telaFontes;
    corpo.querySelector('#f-salvar').onclick = function () {
      var f = { nome: corpo.querySelector('#f-nome').value.trim() || 'Minha fonte', tipo: tipo.value };
      if (f.tipo === 'm3u') f.url = corpo.querySelector('#f-url').value.trim();
      else {
        f.servidor = corpo.querySelector('#f-servidor').value.trim().replace(/\/$/, '');
        f.usuario = corpo.querySelector('#f-usuario').value.trim();
        f.senha = corpo.querySelector('#f-senha').value;
      }
      if ((f.tipo === 'm3u' && !f.url) || (f.tipo === 'xtream' && !f.servidor)) { alert('Preencha o endereço da fonte.'); return; }
      fontes.push(f); salvar(); carregarFonte(f);
    };
  }

  function parseM3U(texto) {
    var linhas = texto.split(/\r?\n/), saida = [], atual = null;
    linhas.forEach(function (linha) {
      linha = linha.trim();
      if (linha.indexOf('#EXTINF') === 0) {
        atual = { nome: linha.split(',').pop().trim() || 'Sem nome', logo: '', grupo: '' };
        var m;
        if ((m = linha.match(/tvg-logo="([^"]*)"/))) atual.logo = m[1];
        if ((m = linha.match(/group-title="([^"]*)"/))) atual.grupo = m[1];
      } else if (linha && linha[0] !== '#' && atual) {
        atual.url = linha; saida.push(atual); atual = null;
      }
    });
    return saida;
  }

  function carregarFonte(f) {
    corpo.innerHTML = '<p class="icp-aviso">Carregando fonte…</p>';
    var promessa;
    if (f.tipo === 'm3u') {
      promessa = fetch(f.url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }).then(parseM3U);
    } else {
      var base = f.servidor + '/player_api.php?username=' + encodeURIComponent(f.usuario) + '&password=' + encodeURIComponent(f.senha);
      var pegar = function (acao, tipo) {
        return fetch(base + '&action=' + acao).then(function (r) { return r.json(); }).then(function (lista) {
          return (lista || []).map(function (s) {
            var id = s.stream_id || s.series_id;
            var ext = tipo === 'live' ? 'm3u8' : (s.container_extension || 'mp4');
            return { nome: s.name, logo: s.stream_icon || s.cover || '', grupo: tipo === 'live' ? 'Ao vivo' : (tipo === 'movie' ? 'Filmes' : 'Séries'),
                     url: f.servidor + '/' + tipo + '/' + encodeURIComponent(f.usuario) + '/' + encodeURIComponent(f.senha) + '/' + id + '.' + ext };
          });
        }).catch(function () { return []; });
      };
      promessa = Promise.all([pegar('get_live_streams', 'live'), pegar('get_vod_streams', 'movie'), pegar('get_series', 'series')])
        .then(function (partes) { return partes[0].concat(partes[1], partes[2]); });
    }
    promessa.then(function (lista) {
      itens = lista;
      if (!itens.length) { corpo.innerHTML = '<p class="icp-aviso">A fonte respondeu, mas veio vazia. Confira o endereço e tente de novo.</p>'; return; }
      telaGrade();
    }).catch(function () {
      corpo.innerHTML = '<p class="icp-aviso">Não consegui ler essa fonte. Pode ser endereço errado, fonte fora do ar, ' +
        'ou bloqueio de CORS do servidor da lista (comum em listas http abertas num site https).</p>' +
        '<button class="icp-btn" onclick="document.querySelector(\'#icp-add\').click()">Tentar outra fonte</button>';
    });
  }

  function telaGrade() {
    corpo.innerHTML =
      '<input class="icp-campo" id="icp-busca" placeholder="Buscar nos ' + itens.length + ' itens…">' +
      '<div class="icp-grade" id="icp-grade"></div>';
    var grade = corpo.querySelector('#icp-grade');
    function desenhar(filtro) {
      var lista = itens.filter(function (i) { return !filtro || i.nome.toLowerCase().indexOf(filtro) > -1; }).slice(0, 300);
      grade.innerHTML = lista.map(function (i) {
        return '<button class="icp-card" data-url="' + esc(i.url) + '" data-nome="' + esc(i.nome) + '">' +
          (i.logo ? '<img loading="lazy" src="' + esc(i.logo) + '" alt="">' : '<img alt="">') +
          '<span>' + esc(i.nome) + '</span><small>' + esc(i.grupo) + '</small></button>';
      }).join('') || '<p class="icp-aviso">Nada encontrado.</p>';
      grade.querySelectorAll('.icp-card').forEach(function (c) {
        c.onclick = function () { tocar(c.dataset.url, c.dataset.nome); };
      });
    }
    desenhar('');
    corpo.querySelector('#icp-busca').oninput = function (e) { desenhar(e.target.value.trim().toLowerCase()); };
  }

  function tocar(url, nome) {
    modal.querySelector('#icp-video-wrap').style.display = 'block';
    modal.querySelector('#icp-titulo').textContent = nome;
    if (hls) { hls.destroy(); hls = null; }
    var ehHls = /\.m3u8($|\?)/i.test(url);
    if (ehHls && !video.canPlayType('application/vnd.apple.mpegurl')) {
      // Android/Chrome: usa hls.js. iPhone/Safari toca HLS nativamente.
      var iniciar = function () {
        hls = new window.Hls(); hls.loadSource(url); hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, function () { video.play().catch(function () {}); });
      };
      if (window.Hls) iniciar();
      else {
        var s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
        s.onload = iniciar; document.head.appendChild(s);
      }
    } else {
      video.src = url; video.play().catch(function () {});
    }
    modal.querySelector('#icp-video-wrap').scrollIntoView({ behavior: 'smooth' });
  }

  modal.querySelector('#icp-cast').onclick = function () {
    // AirPlay (iPhone) e Remote Playback (Chrome/Android) quando disponíveis.
    if (video.webkitShowPlaybackTargetPicker) video.webkitShowPlaybackTargetPicker();
    else if (video.remote && video.remote.prompt) video.remote.prompt().catch(function () { alert('Nenhuma TV encontrada nesta rede.'); });
    else alert('Transmitir não é suportado neste navegador. Espelhe a tela do celular para a TV.');
  };

  fab.onclick = function () { modal.classList.add('aberto'); telaFontes(); };
  modal.querySelector('#icp-fechar').onclick = function () {
    modal.classList.remove('aberto'); video.pause();
    if (hls) { hls.destroy(); hls = null; }
  };
  modal.querySelector('#icp-add').onclick = telaAdicionar;
})();
