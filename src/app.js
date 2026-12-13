'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').replace(/\\/g, '/').toLowerCase();
const clone = o => JSON.parse(JSON.stringify(o));

function hueOf(str) { let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
// Cursor sobre char/stage: nome e autor.
const nameAuthor = x => `${x.name || '?'} — Autor: ${x.author || 'desconhecido'}`;
function portraitHtml(char, cls = 'portrait') {
  if (char && char.portrait) return `<div class="${cls}"><img src="${char.portrait}" alt=""></div>`;
  const name = (char && char.name) || '?';
  return `<div class="${cls}" style="background:#1a1a1a"></div>`;
}

// No generic start screen: empty until a MUGEN/Ikemen is opened.
const demo = { engine: '', root: '', selectPath: '', systemPath: '',
  system: { rows: 0, columns: 0 }, chars: [], stages: [], cells: [], extraStages: [] };
let game = clone(demo), isDemo = true;
let currentLang = 'pt';
let rows = 0, cols = 0, selected = 0, view = 'grid', dirty = false, motifMode = true, selectedStage = '';
let selectedCells = new Set([0]), selectionAnchor = 0;
let history = [], future = [];
let editingCharEntry = null;
let libMode = 'select', unlistedChars = null, unlistedLoading = false;
let soundsData = null, soundsLoading = false, selectedSound = '';

const entryKey = e => norm(e).replace(/\.def$/i, '');
const charByEntry = entry => {
  const key = entryKey(entry);
  const base = key.split('/').pop();
  const all = game.chars.concat(unlistedChars || []);
  return all.find(c => entryKey(c.entry) === key) ||
    all.find(c => entryKey(c.entry).split('/').pop() === base) ||
    all.find(c => entryKey(c.entry).startsWith(key + '/')) ||
    { entry, name: String(entry).split('/').pop().replace(/\.def$/i, ''), author: '', portrait: null, missing: true };
};
const inGrid = entry => game.cells.some(c => c.type === 'char' && norm(c.entry) === norm(entry));
const capacity = () => rows * cols;
const isSelectableCell = i => {
  const c = game.cells[i];
  return !!c && (c.type === 'char' || c.type === 'slot');
};
function setSingleSelection(i) {
  selected = i;
  selectionAnchor = i;
  selectedCells = new Set(isSelectableCell(i) ? [i] : []);
}
function selectCell(i, e = {}) {
  const ctrl = !!(e.ctrlKey || e.metaKey);
  const shift = !!e.shiftKey;
  if (shift && Number.isInteger(selectionAnchor)) {
    const from = Math.min(selectionAnchor, i), to = Math.max(selectionAnchor, i);
    const range = [];
    for (let x = from; x <= to; x++) if (isSelectableCell(x)) range.push(x);
    selectedCells = ctrl ? new Set([...selectedCells, ...range]) : new Set(range);
    selected = i;
    return;
  }
  if (ctrl) {
    if (!isSelectableCell(i)) { selected = i; return; }
    if (selectedCells.has(i) && selectedCells.size > 1) {
      selectedCells.delete(i);
      selected = [...selectedCells].at(-1);
    } else {
      selectedCells.add(i);
      selected = i;
    }
    selectionAnchor = i;
    return;
  }
  setSingleSelection(i);
}
function selectionClass(i) {
  return `${i === selected ? ' selected' : ''}${selectedCells.has(i) && selectedCells.size > 1 ? ' multi-selected' : ''}`;
}
function moveSelectedCells(source, target) {
  const sources = (selectedCells.has(source) && selectedCells.size > 1
    ? [...selectedCells] : [source]).filter(isSelectableCell).sort((a, b) => a - b);
  if (!sources.length || source === target) return false;
  const dRow = Math.floor(target / cols) - Math.floor(source / cols);
  const dCol = (target % cols) - (source % cols);
  const destinations = sources.map(i => {
    const row = Math.floor(i / cols) + dRow, col = (i % cols) + dCol;
    return row >= 0 && row < rows && col >= 0 && col < cols ? row * cols + col : -1;
  });
  if (destinations.some(i => i < 0)) {
    toast('Não cabe mover todos juntos pra aí.');
    return false;
  }
  const sourceSet = new Set(sources), destSet = new Set(destinations);
  const displaced = destinations.filter(i => !sourceSet.has(i));
  const vacated = sources.filter(i => !destSet.has(i));
  const involved = [...new Set([...sources, ...destinations])];
  if (involved.some(i => game.cells[i] && game.cells[i].locked)) {
    toast('Tem casa trancada no caminho.');
    return false;
  }
  mutate(() => {
    const old = game.cells.slice();
    sources.forEach((from, k) => { game.cells[destinations[k]] = old[from]; });
    displaced.forEach((from, k) => { game.cells[vacated[k]] = old[from]; });
    selected = target;
    selectionAnchor = target;
    selectedCells = new Set(destinations);
  }, sources.length > 1 ? `${sources.length} chars movidos juntos.` : 'Chars trocados de lugar.');
  return true;
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3400);
}
function status(msg) { const el = $('#status'); if (el) el.textContent = msg; }

function snapshot() {
  history.push(JSON.stringify({ cells: game.cells, extraStages: game.extraStages, rows, cols, cellSize: game.system && game.system.cellSize, pos: game.system && game.system.pos }));
  if (history.length > 80) history.shift();
  future = [];
}
function mutate(fn, msg) {
  snapshot(); fn(); dirty = true; render();
  if (msg) status(msg);
}
function restore(json) {
  const s = JSON.parse(json);
  game.cells = s.cells; game.extraStages = s.extraStages; rows = s.rows; cols = s.cols;
  if (s.cellSize && game.system) game.system.cellSize = s.cellSize;
  if (s.pos && game.system) game.system.pos = s.pos;
  dirty = true; render();
}
function undo() { if (!history.length) return; future.push(JSON.stringify({ cells: game.cells, extraStages: game.extraStages, rows, cols, cellSize: game.system && game.system.cellSize, pos: game.system && game.system.pos })); restore(history.pop()); }
function redo() { if (!future.length) return; history.push(JSON.stringify({ cells: game.cells, extraStages: game.extraStages, rows, cols, cellSize: game.system && game.system.cellSize, pos: game.system && game.system.pos })); restore(future.pop()); }

function padCells() {
  while (game.cells.length < capacity()) game.cells.push({ type: 'empty', locked: false, comment: '' });
}

function render() {
  padCells();
  // MugenHook is MUGEN-only; Ikemen GO already does animated portraits natively.
  const showHook = !isDemo && game.engine === 'MUGEN';
  document.querySelector('[data-view="hook"]').style.display = showHook ? '' : 'none';
  if (!showHook && view === 'hook') switchView('grid');
  $('#dirty').textContent = dirty ? '● alterações não salvas' : '';
  $('#btnUndo').disabled = !history.length; $('#btnRedo').disabled = !future.length;
  $('#btnOpen').disabled = !isDemo;
  $('#btnCloseGame').disabled = isDemo;
  $('#btnChangeGame').disabled = isDemo;
  $('#btnReload').disabled = isDemo;
  $('#btnSave').disabled = isDemo;
  $('#btnBackup').disabled = isDemo;
  $('#mainLayout').classList.toggle('no-list', isDemo);
  document.body.classList.toggle('game-open', !isDemo);
  renderLibrary();
  if (view === 'grid') renderGrid();
  if (view === 'stages') renderStages();
  renderInspector();
}

function setPortraitDragImage(e, item) {
  const portrait = item.querySelector('.portrait');
  if (!portrait) return;
  // Só o quadradinho com a foto acompanha o mouse, não o item inteiro da lista.
  const ghost = portrait.cloneNode(true);
  ghost.style.cssText += `;position:fixed;left:${e.clientX - 22}px;top:${e.clientY - 22}px;width:44px;height:44px;margin:0;pointer-events:none;z-index:10000;opacity:.92;box-shadow:0 6px 18px #000a`;
  document.body.appendChild(ghost);
  if (e.dataTransfer.setDragImage) {
    const blank = document.createElement('div');
    blank.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;opacity:0';
    document.body.appendChild(blank);
    e.dataTransfer.setDragImage(blank, 0, 0);
    setTimeout(() => blank.remove(), 0);
  }
  const move = ev => {
    if (ev.clientX || ev.clientY) {
      ghost.style.left = (ev.clientX - 22) + 'px';
      ghost.style.top = (ev.clientY - 22) + 'px';
    }
  };
  const done = () => {
    ghost.remove();
    document.removeEventListener('dragover', move, true);
    document.removeEventListener('dragend', done, true);
    document.removeEventListener('drop', done, true);
  };
  document.addEventListener('dragover', move, true);
  document.addEventListener('dragend', done, true);
  document.addEventListener('drop', done, true);
}
function renderLibrary() {
  const q = $('#search').value.trim().toLowerCase();
  // Preserva a posição da barrinha da lista: selecionar um item não
  // pode fazer a lista voltar pro topo.
  const libEl = $('#library');
  const keepScroll = libEl ? libEl.scrollTop : 0;
  const restoreScroll = () => {
    if (!libEl) return;
    libEl.scrollTop = keepScroll;
    requestAnimationFrame(() => { libEl.scrollTop = keepScroll; });
  };
  if (view === 'sounds') {
    const unlistedMode = libMode === 'unlisted';
    $('#libTitle').textContent = unlistedMode ? 'Sounds não selecionáveis' : 'Lista de sounds';
    $('#libTabSelect').classList.toggle('active', !unlistedMode);
    $('#libTabUnlisted').classList.toggle('active', unlistedMode);
    $('#search').placeholder = 'Buscar música…';
    const source = soundsData ? (unlistedMode ? soundsData.unselectable : soundsData.selectable) : [];
    const list = source.filter(snd => !q || `${snd.name} ${snd.entry}`.toLowerCase().includes(q));
    $('#libCount').textContent = soundsData ? `${list.length} ${currentLang === 'en' ? 'of' : currentLang === 'ja' ? '/' : 'de'} ${source.length}` : '';
    $('#library').innerHTML = list.map(snd => `
      <div class="lib-item sound-lib-item ${norm(snd.entry) === norm(selectedSound) ? 'active' : ''}" data-entry="${esc(snd.entry)}" title="Clique pra ouvir">
        <div class="portrait random-portrait">♪</div>
        <div class="meta"><b>${esc(snd.name)}</b><small>${esc(snd.entry)}</small></div>
      </div>`).join('') || `<p class="muted small">${soundsLoading ? 'Procurando músicas…' : 'Nenhuma música aqui.'}</p>`;
    restoreScroll();
    document.querySelectorAll('.sound-lib-item').forEach(el => {
      el.addEventListener('click', () => playSound(el.dataset.entry));
    });
    return;
  }
  if (view === 'stages') {
    const unlistedMode = libMode === 'unlisted';
    $('#libTitle').textContent = unlistedMode ? 'Stages não selecionáveis' : 'Lista de stages';
    $('#libTabSelect').classList.toggle('active', !unlistedMode);
    $('#libTabUnlisted').classList.toggle('active', unlistedMode);
    $('#search').placeholder = 'Buscar stage, autor ou pasta…';
    const byEntry = new Map(game.stages.map(s => [norm(s.entry), s]));
    const selectable = game.extraStages.map(e => byEntry.get(norm(e))).filter(Boolean);
    const unselectable = game.stages.filter(s => !game.extraStages.some(e => norm(e) === norm(s.entry)));
    const source = unlistedMode ? unselectable : selectable;
    const list = source.filter(s => !q || `${s.name} ${s.author} ${s.entry}`.toLowerCase().includes(q));
    $('#libCount').textContent = `${list.length} ${currentLang === 'en' ? 'of' : currentLang === 'ja' ? '/' : 'de'} ${source.length}`;
    $('#library').innerHTML = list.map(s => {
      const idx = game.extraStages.findIndex(e => norm(e) === norm(s.entry));
      return `<div class="lib-item stage-lib-item ${norm(s.entry) === norm(selectedStage) ? 'active' : ''}"
        draggable="${idx >= 0}" data-entry="${esc(s.entry)}" title="${esc(nameAuthor(s))}" ${idx >= 0 ? `data-idx="${idx}"` : ''}>
        <div class="stage-lib-thumb">${stagePreviewHtml(s)}${idx >= 0 ? `<span class="stage-pos">${idx + 1}</span>` : ''}</div>
        <div class="meta"><b>${esc(s.name)}</b><small>${esc(s.entry)}${s.author ? ' · ' + esc(s.author) : ''}</small></div>
      </div>`;
    }).join('') || `<p class="muted small">${unlistedMode ? 'Nenhuma stage fora do select.def.' : 'Nenhuma stage no select.def. Clique em Não selecionáveis e dê dois cliques numa stage pra adicionar.'}</p>`;
    restoreScroll();
    document.querySelectorAll('.stage-lib-item').forEach(el => {
      el.addEventListener('click', () => {
        selectedStage = el.dataset.entry;
        // Sem reconstruir a lista: só marca o item, pra barrinha não voltar pro topo.
        document.querySelectorAll('.stage-lib-item').forEach(x =>
          x.classList.toggle('active', norm(x.dataset.entry) === norm(selectedStage)));
        renderStages();
      });
      el.addEventListener('dblclick', () => {
        if (unlistedMode) mutate(() => game.extraStages.push(el.dataset.entry), 'Stage adicionada às selecionáveis.');
      });
      el.addEventListener('contextmenu', e => {
        e.preventDefault();
        const stage = game.stages.find(x => norm(x.entry) === norm(el.dataset.entry));
        if (stage) showStageMenu(e.clientX, e.clientY, stage);
      });
      el.addEventListener('dragstart', e => {
        if (el.dataset.idx === undefined) return;
        e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'stage', index: Number(el.dataset.idx) }));
      });
      el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', e => {
        e.preventDefault(); el.classList.remove('drop');
        let data; try { data = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
        if (data.kind === 'stage' && el.dataset.idx !== undefined) moveStage(data.index, Number(el.dataset.idx));
      });
    });
    return;
  }
  const unlistedMode = libMode === 'unlisted';
  $('#libTitle').textContent = unlistedMode ? 'Chars não selecionáveis' : 'Lista de chars';
  $('#libTabSelect').classList.toggle('active', !unlistedMode);
  $('#libTabUnlisted').classList.toggle('active', unlistedMode);
  $('#search').placeholder = 'Buscar char, autor ou pasta…';
  const source = unlistedMode ? (unlistedChars || []) : game.chars;
  const list = source.filter(c => {
    return !q || `${c.name} ${c.author} ${c.entry}`.toLowerCase().includes(q);
  });
  $('#libCount').textContent = unlistedMode && unlistedChars === null ? '' : `${list.length} ${currentLang === 'en' ? 'of' : currentLang === 'ja' ? '/' : 'de'} ${source.length}`;
  const randomItem = (!unlistedMode && !isDemo && (!q || 'randomselect'.includes(q))) ? `
    <div class="lib-item" draggable="true" data-entry="randomselect" title="Arraste pra grade">
      <div class="portrait random-portrait">?</div>
      <div class="meta"><b>RandomSelect</b><small>char aleatório</small></div>
    </div>` : '';
  $('#library').innerHTML = randomItem + list.map(c => `
    <div class="lib-item" draggable="true" data-entry="${esc(c.entry)}" title="${esc(nameAuthor(c))}">
      ${portraitHtml(c)}
      <div class="meta"><b>${esc(c.name)}</b><small>${esc(c.entry)}${c.author ? ' · ' + esc(c.author) : ''}</small></div>
    </div>`).join('') || (unlistedMode
      ? `<p class="muted small">${unlistedLoading ? 'Procurando chars fora do select.def…' : 'Nenhum char fora do select.def.'}</p>`
      : '<p class="muted small">Nenhum char aqui. Os chars vêm do select.def; arraste uma pasta de char pra adicionar.</p>');
  restoreScroll();
  document.querySelectorAll('.lib-item').forEach(el => {
    el.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'library', entry: el.dataset.entry }));
      setPortraitDragImage(e, el);
    });
    el.addEventListener('dblclick', () => addToFirstFree(el.dataset.entry));
  });
  observeLazyPortraits();
}

// Portrait da lista só quando o item aparece na tela (MUGEN pesado:
// nada de decodificar o .sff de todo char da pasta chars/ na abertura).
let lazyPortraitObserver = null;
function observeLazyPortraits() {
  if (!window.api || !api.charSmall) return;
  if (lazyPortraitObserver) lazyPortraitObserver.disconnect();
  lazyPortraitObserver = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const el = en.target;
      lazyPortraitObserver.unobserve(el);
      const c = charByEntry(el.dataset.entry);
      if (!c || c.portrait || c._smallRequested) continue;
      c._smallRequested = true;
      api.charSmall(c.entry).then(p => {
        if (!p) return;
        c.portrait = p.img; c.portraitW = p.w; c.portraitH = p.h;
        c.portraitAxisX = p.axisX || 0; c.portraitAxisY = p.axisY || 0;
        const box = el.querySelector('.portrait');
        if (box) box.innerHTML = `<img src="${p.img}" alt="">`;
      }).catch(() => {});
    }
  }, { root: $('#library'), rootMargin: '200px' });
  document.querySelectorAll('.lib-item[data-entry]').forEach(el => {
    const c = charByEntry(el.dataset.entry);
    if (c && !c.portrait) lazyPortraitObserver.observe(el);
  });
}

function addToFirstFree(entry) {
  const i = game.cells.findIndex((c, idx) => idx < capacity() && c.type === 'empty' && !c.locked);
  if (i < 0) { toast('Grade cheia. Aumenta linhas/colunas ou tira alguém.'); return; }
  placeChar(i, entry);
}
function newCharCell(entry) {
  return { type: 'char', entry, stages: [], music: '', order: 1, includestage: null,
    exclude: null, boss: null, hidden: null, unlock: null, zoom: null,
    next: null, previous: null, select: null, extraParams: [], locked: false, comment: '' };
}
function cellChars(cell) {
  if (!cell) return [];
  if (cell.type === 'slot') return cell.chars || [];
  return cell.type === 'char' ? [cell] : [];
}
function addCharToCell(i, entry) {
  const cell = game.cells[i];
  const chars = cellChars(cell).map(c => clone(c));
  chars.push(newCharCell(entry));
  for (const c of chars) { c.previous = 'd'; c.next = 'w'; }
  game.cells[i] = { type: 'slot', entry: chars[0].entry, chars, locked: false, comment: '' };
}
function placeChar(i, entry) {
  if (game.cells[i].locked) { toast('Essa casa tá trancada.'); return; }
  // Char não listado que entra na grade passa pra lista do select.def.
  if (unlistedChars && !game.chars.some(c => norm(c.entry) === norm(entry))) {
    const idx = unlistedChars.findIndex(c => norm(c.entry) === norm(entry));
    if (idx >= 0) game.chars.push(unlistedChars.splice(idx, 1)[0]);
  }
  if (norm(entry) === 'randomselect') {
    mutate(() => {
      game.cells[i] = { type: 'random', params: {}, locked: false, comment: '' };
      setSingleSelection(i);
    }, 'RandomSelect na casa ' + (i + 1) + '.');
    return;
  }
  // Ikemen: dropping a char on an occupied cell adds it to the same slot.
  if (game.engine === 'Ikemen GO' && cellChars(game.cells[i]).length) {
    mutate(() => { addCharToCell(i, entry); setSingleSelection(i); },
      `${charByEntry(entry).name} entrou na mesma casa ${i + 1}.`);
    return;
  }
  mutate(() => {
    game.cells[i] = newCharCell(entry);
    setSingleSelection(i);
  }, `${charByEntry(entry).name} entrou na casa ${i + 1}.`);
}


// One MUGEN background element, drawn with engine semantics: sprite axis at
// (screen centre + start), tiling, window clipping and transparency mode.
const stageAnimRegistry = [];
function bgElementHtml(el, LW, LH, extraScale = [1, 1]) {
  const sp = el.sprite;
  if (!sp) return '';
  let sx = (el.scale ? el.scale[0] : 1) * (el.frameScale ? el.frameScale[0] : 1) * extraScale[0];
  let sy = (el.scale ? el.scale[1] : 1) * (el.frameScale ? el.frameScale[1] : 1) * extraScale[1];
  if (el.type === 'parallax' && el.xscale) sx *= (el.xscale[0] + el.xscale[1]) / 2;
  const w = sp.w * sx, h = sp.h * sy;
  const X = v => (v / LW * 100).toFixed(3) + '%';
  const Y = v => (v / LH * 100).toFixed(3) + '%';
  const left = LW / 2 + el.start[0] + (el.frameOffset ? el.frameOffset[0] : 0) - sp.axisX * sx;
  const top = el.start[1] + (el.frameOffset ? el.frameOffset[1] : 0) - sp.axisY * sy;
  let fx = '';
  if (el.trans === 'add' || el.trans === 'add1') fx = 'mix-blend-mode:screen;';
  else if (el.trans === 'sub') fx = 'mix-blend-mode:difference;';
  else if (el.trans === 'addalpha') fx = `mix-blend-mode:screen;opacity:${Math.max(0, Math.min(1, (el.alpha ? el.alpha[0] : 256) / 256))};`;
  const flip = el.frameFlip && el.frameFlip.includes('H')
    ? `transform:scaleX(-1);transform-origin:${(sp.axisX / sp.w * 100).toFixed(2)}% 50%;` : '';
  const imgAt = (x, y) => {
    const dim = el.trans === 'add1' ? 0.5
      : el.trans === 'addalpha' ? 1 - Math.max(0, Math.min(1, (el.alpha ? el.alpha[1] : 0) / 256)) : 0;
    const dimLayer = dim > 0
      ? `<div class="bg-el" style="left:${X(x)};top:${Y(y)};width:${X(w)};height:${Y(h)};background:#000;opacity:${dim};-webkit-mask-image:url(${sp.img});mask-image:url(${sp.img});-webkit-mask-size:100% 100%;mask-size:100% 100%;${flip}"></div>` : '';
    const animAttr = el.frames && el.frames.length > 1
      ? ` data-anim="${stageAnimRegistry.push(el.frames.map(f => ({ img: f.sprite.img, time: f.time }))) - 1}"` : '';
    return dimLayer + `<img class="bg-el${animAttr ? ' bg-anim' : ''}"${animAttr} src="${sp.img}" style="left:${X(x)};top:${Y(y)};width:${X(w)};height:${Y(h)};${fx}${flip}">`;
  };
  const tileX = el.tile ? el.tile[0] : 0, tileY = el.tile ? el.tile[1] : 0;
  let html = '';
  if (!tileX && !tileY) html = imgAt(left, top);
  else {
    const stepX = w + (el.tilespacing ? el.tilespacing[0] : 0);
    const stepY = h + (el.tilespacing ? el.tilespacing[1] : 0);
    let xs = [left], ys = [top];
    if (tileX && stepX > 0) {
      xs = [];
      let startX = left;
      if (tileX === 1) while (startX > -w) startX -= stepX;
      const count = tileX === 1 ? Math.ceil((LW + w) / stepX) + 1 : tileX;
      for (let i = 0; i < Math.min(count, 200); i++) xs.push(startX + i * stepX);
    }
    if (tileY && stepY > 0) {
      ys = [];
      let startY = top;
      if (tileY === 1) while (startY > -h) startY -= stepY;
      const count = tileY === 1 ? Math.ceil((LH + h) / stepY) + 1 : tileY;
      for (let i = 0; i < Math.min(count, 200); i++) ys.push(startY + i * stepY);
    }
    html = ys.map(y => xs.map(x => imgAt(x, y)).join('')).join('');
  }
  if (el.window) {
    const [x1, y1, x2, y2] = el.window;
    html = `<div class="bg-window" style="clip-path:inset(${Y(Math.max(0, y1))} ${X(Math.max(0, LW - x2))} ${Y(Math.max(0, LH - y2))} ${X(Math.max(0, x1))})">${html}</div>`;
  }
  return html;
}

// Select screen rendered from the motif itself (system.def + system.sff),
// like VSelect's overlay: background, cell positions/size and portraits
// exactly where the game draws them.
function motifScreenHtml() {
  const sys = game.system, motif = game.motif;
  const [LW, LH] = sys.localcoord;
  const X = v => (v / LW * 100).toFixed(3) + '%';
  const Y = v => (v / LH * 100).toFixed(3) + '%';
  const layer = n => motif.bg.filter(el => (n === 0 ? el.layerno <= 0 : el.layerno >= 1)).map(el => bgElementHtml(el, LW, LH)).join('');
  const cellHtml = (cell, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const cx = sys.pos[0] + col * (sys.cellSize[0] + sys.cellSpacing[0]);
    const cy = sys.pos[1] + row * (sys.cellSize[1] + sys.cellSpacing[1]);
    const sel = selectionClass(i);
    const lock = cell.locked ? '<span class="lock">🔒</span>' : '';
    let inner = '';
    const CW = v => (v / sys.cellSize[0] * 100).toFixed(2) + '%';
    const CH = v => (v / sys.cellSize[1] * 100).toFixed(2) + '%';
    const bgCls = motif.cellBg && cell.type !== 'empty' && cell.type !== 'none' ? ' has-bg' : '';
    const randomCls = cell.type === 'random' && motif.randomIcon ? ' has-random' : '';
    if (cell.type === 'random' && motif.randomIcon) {
      // ícone via CSS (variável --random-icon), sem <img> por casa
    } else if (cell.type === 'char' || cell.type === 'slot') {
      const c = charByEntry(cell.entry);
      if (c.portrait && c.portraitW) {
        const lc = String(c.localcoord || '').split(',').map(Number);
        const cs = [LW / (lc[0] > 0 ? lc[0] : 320), LH / (lc[1] > 0 ? lc[1] : 240)];
        const ps = [sys.portraitScale[0] * cs[0], sys.portraitScale[1] * cs[1]];
        const w = c.portraitW * ps[0], h = c.portraitH * ps[1];
        inner += `<img class="cell-portrait" src="${c.portrait}" style="left:${CW(sys.portraitOffset[0] - (c.portraitAxisX || 0) * ps[0])};top:${CH(sys.portraitOffset[1] - (c.portraitAxisY || 0) * ps[1])};width:${CW(w)};height:${CH(h)}">`;
      } else if (c.portrait) {
        inner += `<img class="cell-portrait fill" src="${c.portrait}">`;
      } else {
        inner += ''; // sem portrait no .sff: só o quadrado da casa
      }
      if (cell.type === 'slot') inner += `<span class="ord">+${Math.max(0, cellChars(cell).length - 1)}</span>`;
      else if (cell.order && cell.order !== 1) inner += `<span class="ord">${cell.order}</span>`;
    } else if (cell.type === 'random') inner += '<span class="cell-q">?</span>';
    const title = cell.type === 'char' || cell.type === 'slot'
      ? nameAuthor(charByEntry(cell.entry)) : cell.type;
    return `<div class="cell motif${sel}${bgCls}${randomCls}" data-i="${i}" draggable="${cell.type !== 'empty'}" title="${esc(title)}"
      style="left:${X(cx)};top:${Y(cy)};width:${X(sys.cellSize[0])};height:${Y(sys.cellSize[1])}">${inner}${lock}</div>`;
  };
  // Big portrait of the selected char at p1.face (sprite axis at the offset).
  let face = '';
  const selCell = game.cells[selected];
  if (selCell && (selCell.type === 'char' || selCell.type === 'slot')) {
    const c = charByEntry(selCell.entry), f = sys.p1Face;
    if (!c.bigPortrait && !c._bigRequested && window.api && api.charBig) {
      c._bigRequested = true;
      api.charBig(c.entry).then(big => {
        if (big) { c.bigPortrait = big.img; c.bigW = big.w; c.bigH = big.h; c.bigAxisX = big.axisX; c.bigAxisY = big.axisY; renderGrid(); }
      }).catch(() => {});
    }
    if (f && f.anim !== null && !c.faceAnim && !c._faceRequested && window.api && api.faceAnim) {
      c._faceRequested = true;
      api.faceAnim(c.entry, f.anim).then(fa => { if (fa) { c.faceAnim = fa; renderGrid(); } }).catch(() => {});
    }
    const useAnim = f && f.anim !== null && c.faceAnim;
    const imgSrc = useAnim ? c.faceAnim.img : c.bigPortrait;
    if (imgSrc && f) {
      const iw = useAnim ? c.faceAnim.w : (c.bigW || 120);
      const ih = useAnim ? c.faceAnim.h : (c.bigH || 140);
      const ax = useAnim ? c.faceAnim.axisX : (c.bigAxisX || 0);
      const ay = useAnim ? c.faceAnim.axisY : (c.bigAxisY || 0);
      const lc = String(c.localcoord || '').split(',').map(Number);
      const coordScale = [LW / (lc[0] > 0 ? lc[0] : 320), LH / (lc[1] > 0 ? lc[1] : 240)];
      const w = iw * f.scale[0] * coordScale[0], h = ih * f.scale[1] * coordScale[1];
      const left = f.facing < 0 ? f.offset[0] - (iw - ax) * f.scale[0] * coordScale[0] : f.offset[0] - ax * f.scale[0] * coordScale[0];
      const top = f.offset[1] - ay * f.scale[1] * coordScale[1];
      const flip = f.facing < 0 ? 'transform:scaleX(-1);' : '';
      const img = `<img class="face-img" draggable="false" src="${imgSrc}" style="left:${X(left)};top:${Y(top)};width:${X(w)};height:${Y(h)};${flip}">`;
      face = f.window
        ? `<div class="face-window" style="left:${X(f.window[0])};top:${Y(f.window[1])};width:${X(f.window[2] - f.window[0])};height:${Y(f.window[3] - f.window[1])}">${img.replace(`left:${X(left)}`, `left:${((left - f.window[0]) / (f.window[2] - f.window[0]) * 100).toFixed(3)}%`).replace(`top:${Y(top)}`, `top:${((top - f.window[1]) / (f.window[3] - f.window[1]) * 100).toFixed(3)}%`).replace(`width:${X(w)}`, `width:${(w / (f.window[2] - f.window[0]) * 100).toFixed(3)}%`).replace(`height:${Y(h)}`, `height:${(h / (f.window[3] - f.window[1]) * 100).toFixed(3)}%`)}</div>`
        : img;
    }
    if (sys.p1Name && sys.p1Name.font && sys.p1Name.font.font >= 0) {
      const align = sys.p1Name.font.align;
      const tx = align === 1 ? '0' : align === -1 ? '-100%' : '-50%';
      face += `<div class="face-name" style="left:${X(sys.p1Name.offset[0])};top:${Y(sys.p1Name.offset[1])};transform:translateX(${tx})">${esc(c.name)}</div>`;
    }
  }
  return layer(0) + face +
    game.cells.slice(0, capacity()).map((cell, i) => cell.type === 'none' ? '' : cellHtml(cell, i)).join('') + layer(1);
}


function markPortraitDirty(c, kind) {
  c._portraitDirty = c._portraitDirty || {};
  c._portraitDirty[kind] = true;
}
function attachFaceEvents(grid) {
  const img = grid.querySelector('.face-img');
  const selCell = game.cells[selected];
  if (!img || !selCell || (selCell.type !== 'char' && selCell.type !== 'slot')) return;
  const c = charByEntry(selCell.entry);
  if (!c.bigW) return;
  const sys = game.system, f = sys.p1Face;
  const lc = String(c.localcoord || '').split(',').map(Number);
  const coordScale = [sys.localcoord[0] / (lc[0] > 0 ? lc[0] : 320),
    sys.localcoord[1] / (lc[1] > 0 ? lc[1] : 240)];
  img.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.05 : 1 / 1.05;
    c.bigW = Math.max(1, Math.round(c.bigW * factor));
    c.bigH = Math.max(1, Math.round(c.bigH * factor));
    c.bigAxisX = Math.round((c.bigAxisX || 0) * factor);
    c.bigAxisY = Math.round((c.bigAxisY || 0) * factor);
    markPortraitDirty(c, 'big');
    renderGrid(); syncCharEditInputs();
  }, { passive: false });
  img.addEventListener('pointerdown', e => {
    e.preventDefault();
    const rect = grid.getBoundingClientRect();
    const [LW, LH] = sys.localcoord;
    const startX = e.clientX, startY = e.clientY;
    const startAxis = [c.bigAxisX || 0, c.bigAxisY || 0];
    const move = ev => {
      // Moving the image right/down means lowering the sprite axis.
      c.bigAxisX = Math.round(startAxis[0] -
        (ev.clientX - startX) * LW / rect.width / (f.scale[0] * coordScale[0]));
      c.bigAxisY = Math.round(startAxis[1] -
        (ev.clientY - startY) * LH / rect.height / (f.scale[1] * coordScale[1]));
      markPortraitDirty(c, 'big');
      renderGrid(); syncCharEditInputs();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  // Small portrait (9000,0) in its cell: drag/wheel while editing this char.
  if (editingCharEntry && norm(editingCharEntry) === norm(c.entry)) {
    const cellEl = grid.querySelector(`.cell[data-i="${selected}"]`);
    const small = cellEl && cellEl.querySelector('.cell-portrait');
    if (small && c.portraitW) {
      small.style.pointerEvents = 'auto';
      small.style.cursor = 'move';
      small.addEventListener('wheel', e => {
        e.preventDefault(); e.stopPropagation();
        const factor = e.deltaY < 0 ? 1.05 : 1 / 1.05;
        c.portraitW = Math.max(1, Math.round(c.portraitW * factor));
        c.portraitH = Math.max(1, Math.round(c.portraitH * factor));
        c.portraitAxisX = Math.round((c.portraitAxisX || 0) * factor);
        c.portraitAxisY = Math.round((c.portraitAxisY || 0) * factor);
        markPortraitDirty(c, 'small');
        renderGrid(); syncCharEditInputs();
      }, { passive: false });
      small.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        const rect = cellEl.getBoundingClientRect();
        const startX = e.clientX, startY = e.clientY;
        const startAxis = [c.portraitAxisX || 0, c.portraitAxisY || 0];
        const move = ev => {
          c.portraitAxisX = Math.round(startAxis[0] -
            (ev.clientX - startX) * sys.cellSize[0] / rect.width / (sys.portraitScale[0] * coordScale[0]));
          c.portraitAxisY = Math.round(startAxis[1] -
            (ev.clientY - startY) * sys.cellSize[1] / rect.height / (sys.portraitScale[1] * coordScale[1]));
          markPortraitDirty(c, 'small');
          renderGrid();
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
    }
  }
}
async function imageToRgbaPayload(imgSrc, w, h, axisX, axisY, item) {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = imgSrc; });
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  // Sem suavização: redimensionar o portrait mantém os pixels nítidos,
  // sem borrar/embaçar (nearest neighbor, igual sprite de MUGEN).
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  let bin = '';
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < bytes.length; i += 32768)
    bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { item, w, h, axisX, axisY, rgba: btoa(bin) };
}
async function saveCharPortraits(entry) {
  const c = charByEntry(entry);
  const dirtyKinds = c._portraitDirty || {};
  if (!dirtyKinds.small && !dirtyKinds.big) { toast('Nenhuma alteração de portrait pra salvar nesse char.'); return; }
  if (dirtyKinds.big && !c.bigPortrait && window.api && api.charBig) {
    const big = await api.charBig(c.entry);
    if (big) { c.bigPortrait = big.img; c.bigW = c.bigW || big.w; c.bigH = c.bigH || big.h; }
  }
  const portraits = [];
  if (dirtyKinds.small && c.portrait)
    portraits.push(await imageToRgbaPayload(c.portrait, c.portraitW, c.portraitH,
      c.portraitAxisX || 0, c.portraitAxisY || 0, 0));
  if (dirtyKinds.big && c.bigPortrait)
    portraits.push(await imageToRgbaPayload(c.bigPortrait, c.bigW, c.bigH,
      c.bigAxisX || 0, c.bigAxisY || 0, 1));
  if (!portraits.length) { toast('Não achei a imagem do portrait desse char.'); return; }
  await window.api.charSavePortraits({ entry: c.entry, portraits });
  c._portraitDirty = {};
  c._portraitOriginal = snapshotPortraits(c);
  toast(`Char salvo no .sff: ${c.name}.`);
}

function snapshotPortraits(c) {
  return {
    portrait: c.portrait, portraitW: c.portraitW, portraitH: c.portraitH,
    portraitAxisX: c.portraitAxisX || 0, portraitAxisY: c.portraitAxisY || 0,
    bigPortrait: c.bigPortrait, bigW: c.bigW, bigH: c.bigH,
    bigAxisX: c.bigAxisX || 0, bigAxisY: c.bigAxisY || 0,
  };
}
function syncCharEditInputs() {
  const box = document.querySelector('#charEdit');
  if (!box || !editingCharEntry) return;
  const c = charByEntry(editingCharEntry);
  const set = (id, v) => { const el = box.querySelector(id); if (el && document.activeElement !== el) el.value = v ?? ''; };
  set('#ceSmallW', c.portraitW); set('#ceSmallH', c.portraitH);
  set('#ceSmallX', c.portraitAxisX || 0); set('#ceSmallY', c.portraitAxisY || 0);
  set('#ceBigW', c.bigW); set('#ceBigH', c.bigH);
  set('#ceBigX', c.bigAxisX || 0); set('#ceBigY', c.bigAxisY || 0);
}
function openCharEditor(entry) {
  editingCharEntry = entry;
  const c = charByEntry(entry);
  if (!c._portraitOriginal) c._portraitOriginal = snapshotPortraits(c);
  document.querySelector('#charEdit')?.remove();
  const box = document.createElement('div');
  box.id = 'charEdit';
  box.className = 'char-edit';
  box.innerHTML = `<b>Editar char: ${esc(c.name)}</b>
    <button data-kind="small">Trocar portrait pequeno (9000,0)</button>
    <div class="char-edit-props"><label>Tamanho</label>
      <input id="ceSmallW" type="number" min="1" title="Largura"> x <input id="ceSmallH" type="number" min="1" title="Altura"></div>
    <div class="char-edit-props"><label>Posição</label>
      X <input id="ceSmallX" type="number" title="Eixo X"> Y <input id="ceSmallY" type="number" title="Eixo Y"></div>
    <button data-kind="big">Trocar portrait grande (9000,1)</button>
    <div class="char-edit-props"><label>Tamanho</label>
      <input id="ceBigW" type="number" min="1" title="Largura"> x <input id="ceBigH" type="number" min="1" title="Altura"></div>
    <div class="char-edit-props"><label>Posição</label>
      X <input id="ceBigX" type="number" title="Eixo X"> Y <input id="ceBigY" type="number" title="Eixo Y"></div>
    <button id="charEditReset">Resetar portrait</button>
    <button id="charEditSave">Salvar char</button>
    <button id="charEditBackup">Backup do char</button>
    <button id="charEditClose">Fechar</button>
    <input type="file" accept="image/*" hidden>`;
  document.body.appendChild(box);
  const bindProp = (id, kind, apply) => {
    box.querySelector(id).addEventListener('change', e => {
      const v = Math.round(Number(e.target.value));
      if (!Number.isFinite(v)) { syncCharEditInputs(); return; }
      apply(v);
      markPortraitDirty(c, kind);
      renderGrid(); renderLibrary(); syncCharEditInputs();
    });
  };
  bindProp('#ceSmallW', 'small', v => c.portraitW = Math.max(1, v));
  bindProp('#ceSmallH', 'small', v => c.portraitH = Math.max(1, v));
  bindProp('#ceSmallX', 'small', v => c.portraitAxisX = v);
  bindProp('#ceSmallY', 'small', v => c.portraitAxisY = v);
  bindProp('#ceBigW', 'big', v => c.bigW = Math.max(1, v));
  bindProp('#ceBigH', 'big', v => c.bigH = Math.max(1, v));
  bindProp('#ceBigX', 'big', v => c.bigAxisX = v);
  bindProp('#ceBigY', 'big', v => c.bigAxisY = v);
  box.querySelector('#charEditReset').addEventListener('click', () => {
    if (!c._portraitOriginal) return;
    Object.assign(c, c._portraitOriginal);
    c._portraitDirty = {};
    renderGrid(); renderLibrary(); syncCharEditInputs();
    toast('Portrait resetado pro jeito que tava antes.');
  });
  syncCharEditInputs();
  if (!c.bigPortrait && window.api && api.charBig) {
    api.charBig(c.entry).then(big => {
      if (!big) return;
      c.bigPortrait = big.img; c.bigW = c.bigW || big.w; c.bigH = c.bigH || big.h;
      c.bigAxisX = c.bigAxisX || big.axisX || 0; c.bigAxisY = c.bigAxisY || big.axisY || 0;
      c._bigRequested = true;
      if (c._portraitOriginal && !c._portraitOriginal.bigPortrait)
        Object.assign(c._portraitOriginal, { bigPortrait: c.bigPortrait, bigW: c.bigW, bigH: c.bigH,
          bigAxisX: c.bigAxisX, bigAxisY: c.bigAxisY });
      renderGrid(); syncCharEditInputs();
    }).catch(() => {});
  }
  const input = box.querySelector('input[type=file]');
  let kind = 'big';
  box.querySelectorAll('button[data-kind]').forEach(b => b.addEventListener('click', () => {
    kind = b.dataset.kind; input.click();
  }));
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        if (kind === 'small') {
          const rx = c.portraitW ? (c.portraitAxisX || 0) / c.portraitW : 0;
          const ry = c.portraitH ? (c.portraitAxisY || 0) / c.portraitH : 0;
          c.portrait = reader.result; c.portraitW = img.naturalWidth; c.portraitH = img.naturalHeight;
          c.portraitAxisX = Math.round(rx * c.portraitW); c.portraitAxisY = Math.round(ry * c.portraitH);
        } else {
          const rx = c.bigW ? (c.bigAxisX || 0) / c.bigW : 0;
          const ry = c.bigH ? (c.bigAxisY || 0) / c.bigH : 0;
          c.bigPortrait = reader.result; c.bigW = img.naturalWidth; c.bigH = img.naturalHeight;
          c.bigAxisX = Math.round(rx * c.bigW); c.bigAxisY = Math.round(ry * c.bigH);
          c._bigRequested = true;
        }
        markPortraitDirty(c, kind);
        renderGrid(); renderLibrary(); syncCharEditInputs();
        toast(kind === 'small' ? 'Portrait pequeno trocado. Salve o char pra gravar no .sff.'
          : 'Portrait grande trocado. Salve o char pra gravar no .sff.');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  box.querySelector('#charEditSave').addEventListener('click', async () => {
    try { await saveCharPortraits(entry); } catch (err) { toast('Erro: ' + (err.message || err)); }
  });
  box.querySelector('#charEditBackup').addEventListener('click', async () => {
    try { const r = await window.api.charBackup(entry); toast('Backup do char criado: ' + r.path); }
    catch (err) { toast('Erro: ' + (err.message || err)); }
  });
  box.querySelector('#charEditClose').addEventListener('click', () => {
    editingCharEntry = null; box.remove(); renderGrid();
  });
  renderGrid();
}

function renderGrid() {
  if (isDemo) {
    const grid0 = $('#grid');
    document.querySelector('.screenpack').classList.remove('motif-mode');
    grid0.className = 'empty-start';
    grid0.style.cssText = '';
    grid0.innerHTML = '';
    return;
  }
  const size = 68;
  const grid = $('#grid');
  const screen = document.querySelector('.screenpack');
  if (motifMode && game.motif && game.system && game.system.localcoord) {
    const [LW, LH] = game.system.localcoord;
    screen.classList.add('motif-mode');
    grid.className = 'select-screen';
    const viewEl = $('#viewGrid');
    const availW = Math.max(320, (viewEl ? viewEl.clientWidth : innerWidth) - 32);
    const availH = Math.max(240, (viewEl ? viewEl.clientHeight : innerHeight) - 32);
    // One uniform scale for both axes: the motif is never stretched. It only
    // shrinks to fit a smaller monitor and never grows past MUGEN's pixels.
    const fit = Math.min(1, availW / LW, availH / LH);
    const screenW = Math.max(1, Math.floor(LW * fit));
    const screenH = Math.max(1, Math.round(screenW * LH / LW));
    grid.style.cssText = `aspect-ratio:${LW}/${LH};width:${screenW}px;height:${screenH}px;max-width:none;flex:none;background:rgb(${(game.system.bgClearColor || [0,0,0]).join(',')})`;
    // Fundo da casa e ícone random são iguais pra todas as casas: vão uma
    // vez só como variável CSS, não como <img> repetida em milhares de casas.
    const pctW = v => (v / game.system.cellSize[0] * 100).toFixed(2) + '%';
    const pctH = v => (v / game.system.cellSize[1] * 100).toFixed(2) + '%';
    if (game.motif.cellBg) { const b = game.motif.cellBg, sc = game.system.cellBgScale;
      grid.style.setProperty('--cell-bg', `url(${b.img})`);
      grid.style.setProperty('--cell-bg-left', pctW(-b.axisX * sc[0]));
      grid.style.setProperty('--cell-bg-top', pctH(-b.axisY * sc[1]));
      grid.style.setProperty('--cell-bg-w', pctW(b.w * sc[0]));
      grid.style.setProperty('--cell-bg-h', pctH(b.h * sc[1])); }
    if (game.motif.randomIcon) { const r = game.motif.randomIcon, sc = game.system.cellRandomScale;
      grid.style.setProperty('--random-icon', `url(${r.img})`);
      grid.style.setProperty('--random-left', pctW(-r.axisX * sc[0]));
      grid.style.setProperty('--random-top', pctH(-r.axisY * sc[1]));
      grid.style.setProperty('--random-w', pctW(r.w * sc[0]));
      grid.style.setProperty('--random-h', pctH(r.h * sc[1])); }
    grid.innerHTML = motifScreenHtml();
    const nChars = game.cells.slice(0, capacity()).filter(c => c.type === 'char').length;
    const overflow = game.cells.slice(capacity()).filter(c => c.type === 'char').length;
    attachCellEvents(grid);
    attachFaceEvents(grid);
    attachScreenContext(grid);
    return;
  }
  screen.classList.remove('motif-mode');
  grid.className = 'grid';
  grid.style.cssText = '';
  grid.style.gridTemplateColumns = `repeat(${cols}, ${size}px)`;
  grid.innerHTML = game.cells.slice(0, capacity()).map((cell, i) => {
    const sel = selectionClass(i);
    const lock = cell.locked ? '<span class="lock">🔒</span>' : '';
    if (cell.type === 'none') return `<div class="nocell" style="width:${size}px;height:${size}px"></div>`;
    if (cell.type === 'empty') return `<div class="cell empty${sel}" data-i="${i}" style="width:${size}px;height:${size}px" draggable="false">${lock}</div>`;
    if (cell.type === 'random') return `<div class="cell random${sel}" data-i="${i}" style="width:${size}px;height:${size}px" draggable="true" title="RandomSelect">?${lock}</div>`;
    if (cell.type === 'slot') { const c = charByEntry(cell.entry);
      return `<div class="cell${sel}" data-i="${i}" style="width:${size}px;height:${size}px" draggable="true" title="${esc(nameAuthor(c))}">
      ${portraitHtml(c)}<span class="ord">slot</span>${lock}<div class="name">${esc(c.name)}</div></div>`; }
    const c = charByEntry(cell.entry);
    const ord = cell.order && cell.order !== 1 ? `<span class="ord">order ${cell.order}</span>` : '';
    return `<div class="cell${sel}" data-i="${i}" style="width:${size}px;height:${size}px" draggable="true" title="${esc(nameAuthor(c))}">
      ${portraitHtml(c)}${ord}${lock}<div class="name">${esc(c.name)}</div></div>`;
  }).join('');
  const nChars = game.cells.slice(0, capacity()).filter(c => c.type === 'char').length;
  const overflow = game.cells.slice(capacity()).filter(c => c.type === 'char').length;
  attachCellEvents(grid);
  attachScreenContext(grid);
}

function showCellMenu(x, y, i) {
  hideCellMenu();
  const cell = game.cells[i];
  const menu = document.createElement('div');
  menu.id = 'cellMenu';
  menu.className = 'cell-menu';
  const chars = cellChars(cell);
  const isChar = chars.length > 0;
  const canEdit = isChar && !isDemo;
  const isIkemen = game.engine === 'Ikemen GO';
  let extra = '';
  if (isChar) {
    const first = chars[0], c = charByEntry(first.entry);
    const stageOpts = ['<option value="">(stage aleatória)</option>']
      .concat(game.stages.map(s => `<option value="${esc(s.entry)}" ${norm((first.stages || [])[0]) === norm(s.entry) ? 'selected' : ''}>${esc(s.name)}</option>`)).join('');
    const charRows = chars.map((ch, idx) => {
      const cc = charByEntry(ch.entry);
      return `<div class="slot-char">
        ${isIkemen ? `<label class="check small"><input class="menuBoss" data-idx="${idx}" type="checkbox" ${ch.boss ? 'checked' : ''}> boss=1</label>` : ''}
        ${isIkemen ? `<div class="field"><label>Secreto / desbloqueável</label>
          <select class="menuHidden" data-idx="${idx}">
            <option value="" ${!ch.hidden ? 'selected' : ''}>normal</option>
            <option value="1" ${ch.hidden === 1 ? 'selected' : ''}>secreto selecionável (hidden=1)</option>
            <option value="2" ${ch.hidden === 2 ? 'selected' : ''}>desbloqueável (hidden=2)</option>
            <option value="3" ${ch.hidden === 3 ? 'selected' : ''}>random até desbloquear (hidden=3)</option>
          </select></div>
        <div class="field"><label>Condição pra desbloquear (unlock=)</label>
          <input class="menuUnlock" data-idx="${idx}" value="${esc(ch.unlock || '')}" placeholder="ex.: true"></div>` : ''}
        ${isIkemen && chars.length > 1 ? `<button class="menuRemoveSlotChar" data-idx="${idx}">Tirar este char da casa</button>` : ''}
      </div>`;
    }).join('');
    const addOpts = game.chars.map(ch => `<option value="${esc(ch.entry)}">${esc(ch.name)}</option>`).join('');
    const face = (game.system && game.system.p1Face) || {};
    extra = `
    <div class="cell-menu-head">${esc(c.name)}${chars.length > 1 ? ` +${chars.length - 1} na mesma casa` : ''}${c.author ? `<span class="cell-menu-author">${esc(c.author)}</span>` : ''}</div>
    ${isIkemen ? charRows : ''}
    ${isIkemen ? `<div class="field"><label>Adicionar outro char nesta casa</label>
      <select id="menuAddChar">${addOpts}</select></div>
    <button id="menuAddToCell">Adicionar nesta casa</button>
    <div class="cell-menu-sep"></div>
    <div class="field"><label>Portrait grande do char</label>
      <select id="menuFaceMode">
        <option value="portrait" ${face.anim === null || face.anim === undefined ? 'selected' : ''}>Portrait do char</option>
        <option value="anim" ${face.anim !== null && face.anim !== undefined ? 'selected' : ''}>Animação do char</option>
      </select></div>
    <div class="field"><label>Número da animação</label>
      <input id="menuFaceAnim" type="number" value="${face.anim ?? 0}"></div>
    <button id="menuFaceApply">Aplicar portrait / animação</button>` : ''}
    <div class="cell-menu-sep"></div>
    <div class="field"><label>Stage do char</label><select id="menuStage">${stageOpts}</select></div>
    ${isIkemen ? `<label class="check small"><input id="menuExclude" type="checkbox" ${first.exclude ? 'checked' : ''}> exclude=1 (fora do random/CPU)</label>` : ''}
    <div class="cell-menu-sep"></div>`;
  }
  menu.innerHTML = extra + `
    ${isChar ? `<button data-act="editChar">Editar char</button>
    <button data-act="backupChar">Backup do char</button>
    <button data-act="saveChar">Salvar char</button>` : ''}
    <button data-act="random">RandomSelect</button>
    <button data-act="remove">Remover</button>
    <button data-act="deleteCell">Apagar casa</button>
    <button data-act="edit" ${canEdit ? '' : 'disabled'}>Editar .def</button>`;
  document.body.appendChild(menu);
  menu.style.left = Math.min(x, innerWidth - 320) + 'px';
  menu.style.top = Math.min(y, Math.max(8, innerHeight - menu.offsetHeight - 12)) + 'px';
  if (isChar) {
    const first = chars[0];
    const on = (id, ev, fn) => { const el = menu.querySelector(id); if (el) el.addEventListener(ev, fn); };
    on('#menuStage', 'change', e => mutate(() => { first.stages = e.target.value ? [e.target.value] : []; }));
    on('#menuOrder', 'change', e => mutate(() => { first.order = Math.max(0, Math.min(30, Number(e.target.value) || 0)); }));
    on('#menuInclude', 'change', e => mutate(() => { first.includestage = e.target.value === '' ? null : Number(e.target.value); }));
    on('#menuMusic', 'change', e => mutate(() => { first.music = e.target.value.trim(); }));
    on('#menuExclude', 'change', e => mutate(() => { first.exclude = e.target.checked ? 1 : null; }));
    menu.querySelectorAll('.menuBoss').forEach(el => el.addEventListener('change', () =>
      mutate(() => { chars[Number(el.dataset.idx)].boss = el.checked ? 1 : null; })));
    menu.querySelectorAll('.menuHidden').forEach(el => el.addEventListener('change', () =>
      mutate(() => { chars[Number(el.dataset.idx)].hidden = el.value === '' ? null : Number(el.value); })));
    menu.querySelectorAll('.menuUnlock').forEach(el => el.addEventListener('change', () =>
      mutate(() => { chars[Number(el.dataset.idx)].unlock = el.value.trim() || null; })));
    menu.querySelectorAll('.menuRemoveSlotChar').forEach(el => el.addEventListener('click', () => {
      hideCellMenu();
      mutate(() => {
        const rest = chars.filter((_, idx) => idx !== Number(el.dataset.idx));
        game.cells[i] = rest.length === 1 ? rest[0]
          : { type: 'slot', entry: rest[0].entry, chars: rest, locked: false, comment: '' };
      }, 'Char tirado desta casa.');
    }));
    on('#menuAddToCell', 'click', () => {
      const entry = menu.querySelector('#menuAddChar').value;
      hideCellMenu();
      mutate(() => addCharToCell(i, entry), `${charByEntry(entry).name} entrou na mesma casa ${i + 1}.`);
    });
    on('#menuFaceApply', 'click', async () => {
      const mode = menu.querySelector('#menuFaceMode').value;
      const anim = Number(menu.querySelector('#menuFaceAnim').value) || 0;
      try {
        await window.api.faceDisplay({ mode, anim });
        if (game.system) for (const f of [game.system.p1Face, game.system.p2Face])
          if (f) f.anim = mode === 'anim' ? anim : null;
        hideCellMenu(); render();
        toast(mode === 'anim' ? 'Portrait grande: animação do char.' : 'Portrait grande: portrait do char.');
      } catch (err) { toast('Erro: ' + (err.message || err)); }
    });
  }
  menu.querySelectorAll('button[data-act]').forEach(b => b.addEventListener('click', async () => {
    hideCellMenu();
    const targets = selectedCells.has(i) && selectedCells.size > 1 ? [...selectedCells] : [i];
    if (b.dataset.act === 'random') {
      mutate(() => {
        for (const x of targets) if (!game.cells[x].locked)
          game.cells[x] = { type: 'random', params: {}, locked: false, comment: '' };
        selectedCells = new Set();
      });
    } else if (b.dataset.act === 'remove') {
      mutate(() => {
        for (const x of targets) if (!game.cells[x].locked)
          game.cells[x] = { type: 'empty', locked: false, comment: '' };
        selectedCells = new Set();
      }, targets.length > 1 ? `${targets.length} chars fora da grade (as pastas continuam em chars/).`
        : 'Char fora da grade (a pasta continua em chars/).');
    } else if (b.dataset.act === 'deleteCell') {
      mutate(() => {
        for (const x of targets) if (!game.cells[x].locked)
          game.cells[x] = { type: 'none', locked: false, comment: '' };
        selectedCells = new Set();
      }, 'Casa apagada.');
    } else if (b.dataset.act === 'editChar') {
      openCharEditor(cell.entry);
    } else if (b.dataset.act === 'backupChar') {
      try { const r = await window.api.charBackup(cell.entry); toast('Backup do char criado: ' + r.path); }
      catch (err) { toast('Erro: ' + (err.message || err)); }
    } else if (b.dataset.act === 'saveChar') {
      try { await saveCharPortraits(cell.entry); }
      catch (err) { toast('Erro: ' + (err.message || err)); }
    } else if (b.dataset.act === 'edit') {
      const ok = await window.api.charOpenDef(cell.entry);
      if (!ok) toast('Não achei o .def desse char.');
    }
  }));
}
function hideCellMenu() {
  const m = document.querySelector('#cellMenu');
  if (m) m.remove();
}
document.addEventListener('click', e => {
  if (!e.target.closest('#cellMenu') && !e.target.closest('#btnLang') && !e.target.closest('#btnTheme')) hideCellMenu();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCellMenu(); });

function attachCellEvents(grid) {
  grid.querySelectorAll('.cell').forEach(el => {
    const i = Number(el.dataset.i);
    el.addEventListener('click', e => { selectCell(i, e); renderGrid(); renderInspector(); });
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (!selectedCells.has(i)) setSingleSelection(i);
      else selected = i;
      renderGrid(); renderInspector();
      showCellMenu(e.clientX, e.clientY, i);
    });
    el.addEventListener('dragstart', e => {
      if (!selectedCells.has(i)) setSingleSelection(i);
      const indices = selectedCells.size > 1 ? [...selectedCells] : [i];
      e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'cell', index: i, indices }));
    });
    el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', e => {
      e.preventDefault(); el.classList.remove('drop');
      let data; try { data = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
      if (data.kind === 'library') placeChar(i, data.entry);
      else if (data.kind === 'cell' && data.index !== i) moveSelectedCells(data.index, i);
    });
  });
}

function stagePreviewHtml(s, detail) {
  if (detail && !s._fullPreviewRequested && window.api && api.stagePreview) {
    s._fullPreviewRequested = true;
    api.stagePreview(s.entry).then(bg => { if (bg) { s.previewBg = bg; renderStages(); } }).catch(() => {});
  }
  if (s.previewBg) {
    const [LW, LH] = s.previewBg.localcoord;
    const els = s.previewBg.elements.slice()
      .sort((a, b) => (a.layerno || 0) - (b.layerno || 0))
      .map(el => bgElementHtml(el, LW, LH, [s.previewBg.xscale || 1, s.previewBg.yscale || 1])).join('');
    const bg = `rgb(${(s.previewBg.bgClearColor || [0, 0, 0]).join(',')})`;
    if (detail) {
      // Whole stage, like in MUGEN: fit every BG element inside 1280x720
      // without cropping, centred.
      const availW = Math.max(320, innerWidth - (document.querySelector('#mainLayout').classList.contains('no-list') ? 32 : 324));
      const availH = Math.max(200, innerHeight - 300);
      const fitW = Math.min(1280, availW, availH * 16 / 9);
      const fitH = fitW * 9 / 16;
      let minX = 0, minY = 0, maxX = LW, maxY = LH;
      for (const el of s.previewBg.elements) {
        if (!el.sprite || (el.tile && (el.tile[0] || el.tile[1]))) continue;
        const sx = (el.scale ? el.scale[0] : 1) * (s.previewBg.xscale || 1);
        const sy = (el.scale ? el.scale[1] : 1) * (s.previewBg.yscale || 1);
        const x = LW / 2 + el.start[0] - el.sprite.axisX * sx;
        const y = el.start[1] - el.sprite.axisY * sy;
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x + el.sprite.w * sx); maxY = Math.max(maxY, y + el.sprite.h * sy);
      }
      const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
      const scale = Math.min(fitW / bw, fitH / bh);
      const tx = (fitW - bw * scale) / 2 - minX * scale;
      const ty = (fitH - bh * scale) / 2 - minY * scale;
      return `<div class="stage-preview-bg stage-1280" style="background:${bg};width:${fitW}px;height:${fitH}px"><div class="stage-inner" style="width:${LW}px;height:${LH}px;transform:translate(${tx}px,${ty}px) scale(${scale})">${els}</div></div>`;
    }
    return `<div class="stage-preview-bg" style="aspect-ratio:${LW}/${LH};--ar:${LW / LH};background:${bg}">${els}</div>`;
  }
  if (s.preview) {
    const img = typeof s.preview === 'string' ? s.preview : s.preview.img;
    return `<img class="stage-preview-img${detail ? ' stage-1280-img' : ''}" src="${img}" alt="">`;
  }
  return `<div class="stage-preview-none">sem preview</div>`;
}

function moveStage(from, to) {
  if (to < 0 || to >= game.extraStages.length || from === to) return;
  mutate(() => {
    const [item] = game.extraStages.splice(from, 1);
    game.extraStages.splice(to, 0, item);
  }, 'Ordem das stages alterada.');
}
const musicName = m => String(m || '').split('/').pop().replace(/\.[^.]+$/, '');
function updateStageCharPreview(stage) {
  const host = document.querySelector('.stage-detail-preview');
  if (!host) return;
  host.querySelectorAll('.stage-char-preview').forEach(el => el.remove());
  if (!stage._previewChar || norm(selectedStage) !== norm(stage.entry)) return;
  const info = stage._shaderInfo || {};
  const mode = info.mode || stage._shader || 'sombra';
  const div = document.createElement('div');
  div.className = 'stage-char-preview ' + mode;
  // Igual ao MUGEN: sombra é o sprite do char achatado (yscale) e
  // escurecido nos pés; reflexo é o sprite virado pra baixo do chão.
  const shadowOpacity = Math.min(1, (info.shadowIntensity || 160) / 255);
  const reflectionOpacity = Math.min(1, (info.reflectionIntensity || 160) / 255);
  const yscale = info.shadowYscale || 0.2;
  div.innerHTML = `
    ${mode === 'reflexo'
      ? `<img class="stage-char-reflection" src="${stage._previewChar.img}" style="opacity:${reflectionOpacity}">`
      : `<img class="stage-char-shadow" src="${stage._previewChar.img}" style="opacity:${shadowOpacity};transform:scaleY(${yscale}) skewX(-18deg)">`}
    <img class="stage-char-img" src="${stage._previewChar.img}">
    <button class="stage-char-close" title="Fechar char">×</button>`;
  div.querySelector('.stage-char-close').addEventListener('click', () => { stage._previewChar = null; div.remove(); });
  host.appendChild(div);
}
function showStageMenu(x, y, stage) {
  hideCellMenu();
  const menu = document.createElement('div');
  menu.id = 'cellMenu';
  menu.className = 'cell-menu';
  const inList = game.extraStages.some(e => norm(e) === norm(stage.entry));
  menu.innerHTML = `
    <div class="field"><label>Stage: ${esc(stage.name)}</label></div>
    <button id="stageBackup">Backup do stage</button>
    <button id="stageEditDef">Editar .def</button>
    <button id="stageSave">Salvar stage</button>
    <button id="stageExit">Sair do stage</button>
    <button id="stageShaderBtn">Shader</button>
    <div class="row2 hidden" id="stageShaderOptions">
      <button id="stageShaderShadow">Sombra</button>
      <button id="stageShaderReflection">Reflexo</button>
    </div>
    <div class="cell-menu-sep"></div>
    <div class="field"><label id="stageSoundTitle">Sound: ${stage._music === undefined ? '…' : stage._music ? esc(musicName(stage._music)) : 'nenhum'}</label></div>
    <button id="stageSoundChange">Alterar</button>
    <button id="stageSoundRemove">Remover</button>
    <button id="stageSoundAdd">Adicionar</button>
    <audio id="stageMusicAudio" controls preload="none" style="width:100%"></audio>
    <div id="stageSoundPicker" class="hidden">
      <input id="stageSoundSearch" placeholder="Buscar música…">
      <div id="stageSoundList"></div>
    </div>`;
  document.body.appendChild(menu);
  menu.style.left = Math.min(x, innerWidth - 340) + 'px';
  menu.style.top = Math.min(y, innerHeight - 420) + 'px';
  const syncButtons = () => {
    const has = !!stage._music;
    menu.querySelector('#stageSoundChange').disabled = !has;
    menu.querySelector('#stageSoundRemove').disabled = !has;
    menu.querySelector('#stageSoundAdd').disabled = has;
    const label = menu.querySelector('#stageSoundTitle');
    if (label) label.textContent = 'Sound: ' + (has ? musicName(stage._music) : 'nenhum');
    const detailLabel = document.querySelector('.stage-detail-meta #stageMusicLabel');
    if (detailLabel && norm(selectedStage) === norm(stage.entry))
      detailLabel.textContent = has ? 'Música: ' + musicName(stage._music) : 'Sem música';
    const audio = menu.querySelector('#stageMusicAudio');
    if (audio) {
      if (has && window.api && api.soundFile) {
        api.soundFile(stage._music).then(url => { if (url && audio.isConnected) audio.src = url; }).catch(() => {});
      } else audio.removeAttribute('src');
    }
  };
  if (stage._music === undefined && window.api && api.stageMusic) {
    api.stageMusic(stage.entry).then(m => { stage._music = m || ''; syncButtons(); }).catch(() => { stage._music = ''; syncButtons(); });
  } else syncButtons();
  const openPicker = async () => {
    await loadSounds();
    const picker = menu.querySelector('#stageSoundPicker');
    picker.classList.remove('hidden');
    const renderPick = () => {
      const q = menu.querySelector('#stageSoundSearch').value.trim().toLowerCase();
      const all = soundsData ? soundsData.selectable.concat(soundsData.unselectable) : [];
      menu.querySelector('#stageSoundList').innerHTML = all
        .filter(snd => !q || snd.name.toLowerCase().includes(q))
        .map(snd => `<button class="stage-sound-option" data-entry="${esc(snd.entry)}">♪ ${esc(snd.name)}</button>`).join('')
        || '<p class="muted small">Nenhuma música encontrada.</p>';
      menu.querySelectorAll('.stage-sound-option').forEach(b => b.addEventListener('click', async () => {
        try {
          stage._music = await api.stageSetMusic(stage.entry, b.dataset.entry);
          soundsData = null;
          picker.classList.add('hidden'); syncButtons();
          toast('Música da stage salva no .def dela (com backup).');
        } catch (err) { toast(String(err.message || err)); }
      }));
    };
    menu.querySelector('#stageSoundSearch').addEventListener('input', renderPick);
    renderPick();
  };
  const syncShader = info => {
    const mode = typeof info === 'string' ? info : info.mode;
    stage._shader = mode;
    stage._shaderInfo = typeof info === 'string' ? { mode } : info;
    menu.querySelector('#stageShaderShadow').classList.toggle('active', mode === 'sombra');
    menu.querySelector('#stageShaderReflection').classList.toggle('active', mode === 'reflexo');
    updateStageCharPreview(stage);
  };
  if (window.api && api.stageShader) api.stageShader(stage.entry).then(syncShader).catch(() => {});
  const setShader = async mode => {
    try {
      syncShader(await api.stageSetShader(stage.entry, mode));
      toast(mode === 'reflexo' ? 'Shader do stage: reflexo (backup do .def criado).' : 'Shader do stage: sombra (backup do .def criado).');
    } catch (err) { toast(String(err.message || err)); }
  };
  menu.querySelector('#stageBackup').addEventListener('click', async () => {
    try { const r = await api.stageBackup(stage.entry); toast('Backup do stage criado: ' + r.path); }
    catch (err) { toast('Erro: ' + (err.message || err)); }
    hideCellMenu();
  });
  menu.querySelector('#stageEditDef').addEventListener('click', async () => {
    const ok = await api.stageOpenDef(stage.entry);
    if (!ok) toast('Não achei o .def desse stage.');
    hideCellMenu();
  });
  menu.querySelector('#stageSave').addEventListener('click', async () => {
    try {
      if (stage._music !== undefined) await api.stageSetMusic(stage.entry, stage._music || null, true);
      if (stage._shader) await api.stageSetShader(stage.entry, stage._shader, true);
      toast('Stage salvo.');
    } catch (err) { toast('Erro: ' + (err.message || err)); }
    hideCellMenu();
  });
  menu.querySelector('#stageExit').addEventListener('click', () => {
    selectedStage = '';
    hideCellMenu();
    renderLibrary(); renderStages();
  });
  menu.querySelector('#stageShaderBtn').addEventListener('click', () =>
    menu.querySelector('#stageShaderOptions').classList.toggle('hidden'));
  menu.querySelector('#stageShaderShadow').addEventListener('click', () => setShader('sombra'));
  menu.querySelector('#stageShaderReflection').addEventListener('click', () => setShader('reflexo'));
  menu.querySelector('#stageSoundChange').addEventListener('click', openPicker);
  menu.querySelector('#stageSoundAdd').addEventListener('click', openPicker);
  menu.querySelector('#stageSoundRemove').addEventListener('click', async () => {
    try {
      stage._music = await api.stageSetMusic(stage.entry, null);
      soundsData = null; syncButtons();
      toast('Música removida da stage (backup do .def criado).');
    } catch (err) { toast(String(err.message || err)); }
  });
}
function wireStageSounds(selStage) {
  // Botão direito no preview abre o mini menu da stage.
  const preview = document.querySelector('.stage-detail');
  if (preview) preview.addEventListener('contextmenu', e => {
    e.preventDefault();
    showStageMenu(e.clientX, e.clientY, selStage);
  });
  if (selStage._music === undefined && window.api && api.stageMusic) {
    api.stageMusic(selStage.entry).then(m => {
      selStage._music = m || '';
      const label = $('#stageMusicLabel');
      if (label && norm(selectedStage) === norm(selStage.entry))
        label.textContent = selStage._music ? 'Música: ' + musicName(selStage._music) : 'Sem música';
    }).catch(() => {});
  }
}
let stageAnimTimer = null;
function startStageAnimation() {
  if (stageAnimTimer) { clearInterval(stageAnimTimer); stageAnimTimer = null; }
  const imgs = document.querySelectorAll('.stage-detail-preview .bg-anim');
  if (!imgs.length) return;
  const state = [...imgs].map(img => ({ img, frames: stageAnimRegistry[Number(img.dataset.anim)] || [], i: 0, tick: 0 }));
  stageAnimTimer = setInterval(() => {
    for (const st of state) {
      if (!st.img.isConnected || st.frames.length < 2) continue;
      st.tick++;
      if (st.tick >= (st.frames[st.i].time || 1)) {
        st.tick = 0;
        st.i = (st.i + 1) % st.frames.length;
        st.img.src = st.frames[st.i].img;
      }
    }
  }, 1000 / 60);
}
function renderStages() {
  const byEntry = new Map(game.stages.map(s => [norm(s.entry), s]));
  const inList = game.extraStages.map(e => byEntry.get(norm(e))).filter(Boolean);
  const inSet = new Set(game.extraStages.map(norm));
  const outList = game.stages.filter(s => !inSet.has(norm(s.entry)));
  const card = (s, idx, listed) => {
    const assigned = game.cells.filter(c => c.type === 'char' && (c.stages || []).some(x => norm(x) === norm(s.entry))).length;
    return `<div class="stage-card stage-row" data-entry="${esc(s.entry)}" title="${esc(nameAuthor(s))}" ${listed ? `draggable="true" data-idx="${idx}"` : ''}>
      <div class="stage-thumb">${stagePreviewHtml(s)}${listed ? `<span class="stage-pos">${idx + 1}</span>` : ''}</div>
      <div class="meta"><b>${esc(s.name)}</b>
        <small>${esc(s.entry)}${s.author ? ' · ' + esc(s.author) : ''}${assigned ? ` · stage de ${assigned} char(s)` : ''}</small></div>
      <div class="stage-actions">
        ${listed
          ? `<button class="stage-up" data-idx="${idx}" title="Subir na ordem">↑</button>
             <button class="stage-down" data-idx="${idx}" title="Descer na ordem">↓</button>
             <button class="stage-remove" data-entry="${esc(s.entry)}">Tirar da lista</button>`
          : `<button class="stage-add" data-entry="${esc(s.entry)}">Adicionar à lista</button>`}
        <button class="assign-stage" data-entry="${esc(s.entry)}">Usar neste char</button>
      </div>
    </div>`;
  };
  const selStage = selectedStage === '' ? null : (game.stages.find(s => norm(s.entry) === norm(selectedStage)) || inList[0] || outList[0]);
  if (selStage) selectedStage = selStage.entry;
  const selIdx = selStage ? game.extraStages.findIndex(e => norm(e) === norm(selStage.entry)) : -1;
  $('#stageList').innerHTML = (selStage ? `
    <div class="stage-detail">
      <div class="stage-detail-preview">${stagePreviewHtml(selStage, true)}</div>
      <div class="stage-detail-meta"><h3 class="stage-detail-name">${esc(selStage.name)}</h3></div>
    </div>` : '') + '';
  if (selStage) { wireStageSounds(selStage); updateStageCharPreview(selStage); startStageAnimation(); }
  const move = moveStage;
  document.querySelectorAll('.stage-up').forEach(b => b.addEventListener('click', () => move(Number(b.dataset.idx), Number(b.dataset.idx) - 1)));
  document.querySelectorAll('.stage-down').forEach(b => b.addEventListener('click', () => move(Number(b.dataset.idx), Number(b.dataset.idx) + 1)));
  document.querySelectorAll('.stage-add').forEach(b => b.addEventListener('click', () =>
    mutate(() => game.extraStages.push(b.dataset.entry), 'Stage adicionada à lista.')));
  document.querySelectorAll('.stage-remove').forEach(b => b.addEventListener('click', () =>
    mutate(() => { game.extraStages = game.extraStages.filter(x => norm(x) !== norm(b.dataset.entry)); }, 'Stage fora da lista.')));
  document.querySelectorAll('.assign-stage').forEach(b => b.addEventListener('click', () => assignStage(b.dataset.entry)));
  document.querySelectorAll('.stage-card').forEach(el => {
    el.addEventListener('dragstart', e => {
      if (el.dataset.idx === undefined) return;
      e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'stage', index: Number(el.dataset.idx) }));
    });
    el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', e => {
      e.preventDefault(); el.classList.remove('drop');
      let data; try { data = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
      if (data.kind === 'cell') { selected = data.index; assignStage(el.dataset.entry); }
      else if (data.kind === 'stage' && el.dataset.idx !== undefined) move(data.index, Number(el.dataset.idx));
    });
  });
}

function renderInspector() { /* funções da casa ficam no menu do botão direito */ }

// ---- MugenHook tab ----
let hookInfo = null, hookActions = [], hookPreviewTimer = null, hookSpritesCache = {}, hookFrames = [], hookPlaying = true, hookFrameIdx = 0;
function attachHookCellEvents() {
  document.querySelectorAll('#hookScreen .cell').forEach(el => {
    el.addEventListener('click', e => { selectCell(Number(el.dataset.i), e); renderHook(); });
  });
}
async function renderHook() {
  const box = $('#hookBox');
  if (isDemo) { box.innerHTML = '<p class="muted">Abre seu MUGEN pra configurar as animações do MugenHook.</p>'; return; }
  try { hookInfo = await window.api.hookGet(); }
  catch (err) { box.innerHTML = `<p class="muted">${esc(String(err.message || err))}</p>`; return; }
  const cell = game.cells[selected];
  const row = Math.floor(selected / cols), col = selected % cols;
  if (!cell || cell.type !== 'char') {
    box.innerHTML = `<p class="view-note">Clica num char na tela pra escolher as animações dele no MugenHook.</p>
      <div class="hook-screen-wrap"><div id="hookScreen" class="select-screen hook-screen"
        style="aspect-ratio:${game.system.localcoord[0]}/${game.system.localcoord[1]};--screen-ratio:${game.system.localcoord[0] / game.system.localcoord[1]}">
        ${game.motif ? motifScreenHtml() : ''}</div></div>`;
    attachHookCellEvents();
    return;
  }
  const c = charByEntry(cell.entry);
  const { actions, airRel } = await window.api.charActions(cell.entry);
  hookActions = actions;
  const existing = hookInfo.entries.find(e => hookInfo.mode === 1
    ? e.charId === selected : (e.row === row && e.col === col));
  const has = a => actions.some(x => x.action === a);
  const val = (v, d) => existing ? v : (has(d) ? d
    : ([181, 190, 0].find(has) ?? (actions[0] ? actions[0].action : 0)));
  const opts = sel => actions.map(a =>
    `<option value="${a.action}" ${a.action === sel ? 'selected' : ''}>Anim ${a.action} (${a.frames} frames)</option>`).join('');
  const face = game.system.p1Face || { offset: [0, 0], scale: [1, 1] };
  box.innerHTML = `
    <div class="hook-screen-wrap">
      <div id="hookScreen" class="select-screen hook-screen"
        style="aspect-ratio:${game.system.localcoord[0]}/${game.system.localcoord[1]};--screen-ratio:${game.system.localcoord[0] / game.system.localcoord[1]}">
        ${game.motif ? motifScreenHtml() : ''}
        <img id="hookOverlay" class="hook-overlay" alt="" draggable="false">
      </div>
      <div class="hook-screen-bar">
        <button id="hookPlay">▶ Play</button>
        <button id="hookStop">■ Stop</button>
      </div>
    </div>
    <div class="hook-grid">
      <div class="hook-preview-box">
        <div id="hookPreview" class="hook-preview"></div>
        <button id="hookPlaySelect">▶ Ver animação de seleção</button>
      </div>
      <div class="hook-form">
        <h3>${esc(c.name)}</h3>
        <div class="field"><label>Animação na tela (stance)</label><select id="hookAnim">${opts(val(existing?.anim, 0))}</select></div>
        <div class="field"><label>Animação alternativa (P2)</label><select id="hookAltAnim">${opts(val(existing?.altAnim, 0))}</select></div>
        <div class="field"><label>Animação ao selecionar</label><select id="hookSelectAnim">${opts(val(existing?.selectAnim, 180))}</select></div>
        <div class="field"><label>Seleção alternativa (P2)</label><select id="hookAltSelectAnim">${opts(val(existing?.altSelectAnim, 180))}</select></div>
        <div class="row2">
          <div class="field"><label>Posição X na tela</label><input id="hookPosX" type="number" step="1" value="${Math.round(face.offset[0])}"></div>
          <div class="field"><label>Posição Y na tela</label><input id="hookPosY" type="number" step="1" value="${Math.round(face.offset[1])}"></div>
        </div>
        <div class="row2">
          <div class="field"><label>Escala da tela X</label><input id="hookFaceScaleX" type="number" step="0.05" min="0.05" value="${face.scale[0]}"></div>
          <div class="field"><label>Escala da tela Y</label><input id="hookFaceScaleY" type="number" step="0.05" min="0.05" value="${face.scale[1]}"></div>
        </div>
        <div class="row2">
          <div class="field"><label>Escala do char X</label><input id="hookScaleX" type="number" step="0.05" min="0.05" value="${existing ? existing.scaleX : 1}"></div>
          <div class="field"><label>Escala do char Y</label><input id="hookScaleY" type="number" step="0.05" min="0.05" value="${existing ? existing.scaleY : 1}"></div>
        </div>
        <label class="check small"><input id="hookEnable" type="checkbox" checked> Ativar animated portraits no mugenhook.ini</label>
        <p><button id="hookSave" class="save">Salvar no MugenHook</button></p>
      </div>
    </div>
    ${hookInfo.entries.length ? `<h3 class="stage-section">Entradas no animatedPortraits.dat (${hookInfo.entries.length})</h3>
      <div class="hook-entries">${hookInfo.entries.map(e => `<code>${esc(e.raw)}</code>`).join('')}</div>` : ''}`;
  const preview = async (action, label) => {
    const { frames, sprites } = await window.api.charAnimFrames({ entry: cell.entry, action });
    hookSpritesCache[action] = sprites;
    playHookPreview(frames, label);
  };
  $('#hookAnim').addEventListener('change', e => preview(Number(e.target.value), `Anim ${e.target.value}`));
  $('#hookSelectAnim').addEventListener('change', e => preview(Number(e.target.value), `Seleção: anim ${e.target.value}`));
  $('#hookPlaySelect').addEventListener('click', () =>
    preview(Number($('#hookSelectAnim').value), `Seleção: anim ${$('#hookSelectAnim').value}`));
  $('#hookPlay').addEventListener('click', () => { hookPlaying = true; startHookTimer(); });
  $('#hookStop').addEventListener('click', () => { hookPlaying = false; clearInterval(hookPreviewTimer); });
  ['hookPosX', 'hookPosY', 'hookFaceScaleX', 'hookFaceScaleY', 'hookScaleX', 'hookScaleY']
    .forEach(id => $('#' + id).addEventListener('input', drawHookFrame));
  attachHookCellEvents();
  const overlay = $('#hookOverlay'), screenEl = $('#hookScreen');
  overlay.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.05 : 1 / 1.05;
    for (const id of ['hookScaleX', 'hookScaleY']) {
      const el = $('#' + id);
      const v = Math.min(10, Math.max(0.05, (Number(el.value) || 1) * factor));
      el.value = v.toFixed(2);
    }
    drawHookFrame();
  }, { passive: false });
  overlay.addEventListener('pointerdown', e => {
    e.preventDefault();
    const rect = screenEl.getBoundingClientRect();
    const [LW, LH] = game.system.localcoord;
    const startX = e.clientX, startY = e.clientY;
    const origX = Number($('#hookPosX').value) || 0, origY = Number($('#hookPosY').value) || 0;
    const move = ev => {
      $('#hookPosX').value = Math.round(origX + (ev.clientX - startX) / rect.width * LW);
      $('#hookPosY').value = Math.round(origY + (ev.clientY - startY) / rect.height * LH);
      drawHookFrame();
    };
    const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
  $('#hookSave').addEventListener('click', async () => {
    const anims = [$('#hookAnim'), $('#hookAltAnim'), $('#hookSelectAnim'), $('#hookAltSelectAnim')]
      .map(el => Number(el.value));
    const sprites = [];
    for (const a of [...new Set(anims)]) {
      if (!hookSpritesCache[a]) {
        const r = await window.api.charAnimFrames({ entry: cell.entry, action: a });
        hookSpritesCache[a] = r.sprites;
      }
      sprites.push(...hookSpritesCache[a]);
    }
    const entry = {
      row, col, charId: selected,
      anim: anims[0], altAnim: anims[1], selectAnim: anims[2], altSelectAnim: anims[3],
      air: airRel, scaleX: Number($('#hookScaleX').value) || 1, scaleY: Number($('#hookScaleY').value) || 1,
    };
    try {
      const r = await window.api.hookSaveEntry({ entry, sprites, enableFlags: $('#hookEnable').checked,
        face: { offset: [Number($('#hookPosX').value) || 0, Number($('#hookPosY').value) || 0],
          scale: [Number($('#hookFaceScaleX').value) || 1, Number($('#hookFaceScaleY').value) || 1] } });
      toast(r.installed
        ? 'Animações salvas no MugenHook.'
        : 'Cfg salvo. Falta o MugenHook.asi na pasta do MUGEN pra funcionar no jogo.');
      renderHook();
    } catch (err) { toast('Erro: ' + (err.message || err)); }
  });
  preview(Number($('#hookAnim').value), `Anim ${$('#hookAnim').value}`);
}
function playHookPreview(frames, label) {
  const labelEl = $('#hookPreviewLabel');
  if (labelEl) labelEl.textContent = label;
  hookFrames = frames.filter(f => f.img);
  hookFrameIdx = 0;
  drawHookFrame();
  startHookTimer();
}
function startHookTimer() {
  clearInterval(hookPreviewTimer);
  if (!hookPlaying || !hookFrames.length) return;
  let tick = 0;
  hookPreviewTimer = setInterval(() => {
    tick++;
    if (tick >= hookFrames[hookFrameIdx].time) {
      tick = 0;
      hookFrameIdx = (hookFrameIdx + 1) % hookFrames.length;
      drawHookFrame();
    }
  }, 1000 / 60);
}
function drawHookFrame() {
  const f = hookFrames[hookFrameIdx];
  const box = $('#hookPreview'), overlay = $('#hookOverlay');
  if (!f) { if (box) box.innerHTML = '<span class="muted">sem frames</span>'; return; }
  if (box) {
    const maxW = Math.max(...hookFrames.map(x => x.w)), maxH = Math.max(...hookFrames.map(x => x.h));
    const scale = Math.min(240 / maxW, 280 / maxH, 3);
    const left = 130 - f.axisX * scale + f.x * scale;
    const top = 290 - f.axisY * scale + f.y * scale;
    box.innerHTML = `<img src="${f.img}" style="left:${left}px;top:${top}px;width:${f.w * scale}px;height:${f.h * scale}px;${f.flip.includes('H') ? 'transform:scaleX(-1);' : ''}">`;
  }
  if (overlay && game.system) {
    const [LW, LH] = game.system.localcoord;
    const num = (id, d) => { const el = $(id); const v = el ? Number(el.value) : NaN; return Number.isFinite(v) ? v : d; };
    const face = game.system.p1Face || { offset: [0, 0], scale: [1, 1] };
    const posX = num('#hookPosX', face.offset[0]), posY = num('#hookPosY', face.offset[1]);
    const effX = num('#hookFaceScaleX', face.scale[0]) * num('#hookScaleX', 1);
    const effY = num('#hookFaceScaleY', face.scale[1]) * num('#hookScaleY', 1);
    overlay.src = f.img;
    overlay.style.left = ((posX - f.axisX * effX + f.x * effX) / LW * 100) + '%';
    overlay.style.top = ((posY - f.axisY * effY + f.y * effY) / LH * 100) + '%';
    overlay.style.width = (f.w * effX / LW * 100) + '%';
    overlay.style.height = (f.h * effY / LH * 100) + '%';
    overlay.style.transform = f.flip.includes('H') ? 'scaleX(-1)' : '';
  }
}

async function loadSounds() {
  if (soundsData || soundsLoading || isDemo) return;
  soundsLoading = true; renderLibrary();
  try {
    soundsData = await window.api.soundsList();
    status(`${soundsData.selectable.length} sounds selecionáveis, ${soundsData.unselectable.length} não selecionáveis.`);
  } catch (err) { toast(String(err.message || err)); soundsData = { selectable: [], unselectable: [] }; }
  soundsLoading = false; renderLibrary();
}
async function playSound(entry) {
  selectedSound = entry;
  document.querySelectorAll('.sound-lib-item').forEach(x =>
    x.classList.toggle('active', norm(x.dataset.entry) === norm(entry)));
  const all = soundsData ? soundsData.selectable.concat(soundsData.unselectable) : [];
  const snd = all.find(x => norm(x.entry) === norm(entry));
  $('#soundName').textContent = snd ? snd.name : entry;
  $('#soundEntry').textContent = entry;
  try {
    const url = await window.api.soundFile(entry);
    const audio = $('#soundAudio');
    if (url) { audio.src = url; await audio.play(); }
  } catch (err) { toast('Não consegui tocar essa música.'); }
}
function switchView(v) {
  view = v;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === v));
  $('#viewGrid').classList.toggle('hidden', v !== 'grid');
  $('#viewStages').classList.toggle('hidden', v !== 'stages');
  $('#viewSounds').classList.toggle('hidden', v !== 'sounds');
  $('#viewHook').classList.toggle('hidden', v !== 'hook');
  if (v === 'hook') renderHook();
  renderLibrary(); if (v === 'stages') renderStages();
  if (v === 'sounds') loadSounds();
}

// ---- wiring ----
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => switchView(t.dataset.view)));
$('#search').addEventListener('input', renderLibrary);
$('#libTabSelect').addEventListener('click', () => { libMode = 'select'; renderLibrary(); });
$('#libTabUnlisted').addEventListener('click', async () => {
  libMode = 'unlisted';
  if (view === 'stages' || view === 'sounds') { renderLibrary(); return; }
  if (unlistedChars !== null || unlistedLoading || isDemo) { renderLibrary(); return; }
  unlistedLoading = true; renderLibrary();
  try {
    status('Procurando chars fora do select.def…');
    unlistedChars = await window.api.unlistedChars();
    status(`${unlistedChars.length} chars não selecionáveis (fora do select.def).`);
  } catch (err) { toast(String(err.message || err)); unlistedChars = []; }
  unlistedLoading = false; renderLibrary();
});
$('#btnUndo').addEventListener('click', undo);
$('#btnRedo').addEventListener('click', redo);


const libPanel = $('#libraryPanel');
libPanel.addEventListener('dragover', e => e.preventDefault());
libPanel.addEventListener('drop', e => {
  e.preventDefault();
  let data; try { data = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
  if (data.kind === 'cell') {
    const indices = (data.indices && data.indices.length ? data.indices : [data.index])
      .filter(x => game.cells[x] && game.cells[x].type === 'char' && !game.cells[x].locked);
    if (!indices.length) { toast('Casa trancada.'); return; }
    mutate(() => {
      for (const x of indices) game.cells[x] = { type: 'empty', locked: false, comment: '' };
      selectedCells = new Set();
    }, indices.length > 1 ? `${indices.length} chars tirados da grade.` : 'Char tirado da grade.');
  }
});

function applyOpenedGame(data, changed = false) {
  game = data; isDemo = false; libMode = 'select'; unlistedChars = null; soundsData = null; selectedSound = '';
  rows = data.system.rows; cols = data.system.columns;
  dirty = false; history = []; future = []; selectedStage = '';
  $('#search').value = '';
  padCells(); setSingleSelection(0); switchView('grid'); render();
  status(`${data.engine} ${changed ? 'alterado e aberto' : 'aberto'}: ${data.chars.length} chars instalados, ${data.stages.length} stages. Grade ${rows}×${cols} do system.def.`);
  toast(changed ? 'MUGEN alterado. Novo jogo aberto no programa.' : 'Jogo aberto. Arrasta os chars pra posicionar.');
}
async function openGame(changing = false) {
  if (changing && !isDemo && dirty &&
      !window.confirm('Você tem alterações não salvas no jogo atual. Trocar de MUGEN mesmo assim?')) return;
  try {
    status(changing ? 'Selecionando o executável do novo MUGEN…' : 'Abrindo pelo executável…');
    const data = await window.api.openDialog(changing);
    if (!data) { status('Pronto.'); return; }
    applyOpenedGame(data, changing && !isDemo);
  } catch (err) { toast(String(err.message || err)); status('Não consegui abrir.'); }
}
$('#btnOpen').addEventListener('click', () => openGame(false));
$('#btnChangeGame').addEventListener('click', () => openGame(true));
async function closeGame() {
  if (isDemo) return;
  if (dirty && !window.confirm('Você tem alterações não salvas. Fechar o jogo mesmo assim?')) return;
  await window.api.closeGame();
  game = clone(demo); isDemo = true;
  rows = 0; cols = 0; dirty = false; history = []; future = []; selectedStage = '';
  $('#search').value = '';
  setSingleSelection(0); switchView('grid'); render();
  status('Pronto.');
  toast('Jogo fechado.');
}
$('#btnCloseGame').addEventListener('click', closeGame);
async function reloadGame() {
  if (isDemo) return;
  if (dirty && !window.confirm('Você tem alterações não salvas. Recarregar o MUGEN mesmo assim?')) return;
  try {
    status('Recarregando o MUGEN…');
    const data = await window.api.reloadGame();
    if (!data) { status('Pronto.'); return; }
    applyOpenedGame(data, false);
    status('MUGEN recarregado.');
    toast('MUGEN recarregado.');
  } catch (err) { toast(String(err.message || err)); status('Não consegui recarregar.'); }
}
$('#btnReload').addEventListener('click', reloadGame);


// Right-click on a spot of the select screen that has no cell creates a new
// empty cell there (expanding the grid, shifting pos when going left/up).
function createCellAt(row, col) {
  if (!Number.isFinite(row) || !Number.isFinite(col)) return;
  if (row >= 0 && row < rows && col >= 0 && col < cols) {
    const i = row * cols + col;
    if (game.cells[i] && game.cells[i].type === 'none')
      mutate(() => { game.cells[i] = { type: 'empty', locked: false, comment: '' }; setSingleSelection(i); },
        'Casa vazia criada. Arrasta um char pra ela e salva pra gravar no MUGEN.');
    return;
  }
  const leftAdd = Math.max(0, -col), topAdd = Math.max(0, -row);
  const newCols = Math.min(200, cols + leftAdd + Math.max(0, col - cols + 1));
  const newRows = Math.min(200, rows + topAdd + Math.max(0, row - rows + 1));
  mutate(() => {
    const old = game.cells, oldCols = cols, oldRows = rows;
    const next = [];
    for (let r = 0; r < newRows; r++)
      for (let c = 0; c < newCols; c++) {
        const or = r - topAdd, oc = c - leftAdd;
        next.push((or >= 0 && or < oldRows && oc >= 0 && oc < oldCols && old[or * oldCols + oc]) ||
          { type: (r === row + topAdd && c === col + leftAdd) ? 'empty' : 'none', locked: false, comment: '' });
      }
    rows = newRows; cols = newCols; game.cells = next;
    if (game.system) {
      game.system.rows = rows; game.system.columns = cols;
      if (game.system.pos) {
        game.system.pos = [
          game.system.pos[0] - leftAdd * (game.system.cellSize[0] + game.system.cellSpacing[0]),
          game.system.pos[1] - topAdd * (game.system.cellSize[1] + game.system.cellSpacing[1])];
      }
    }
    setSingleSelection((row + topAdd) * cols + (col + leftAdd));
  }, 'Casa vazia criada. Arrasta um char pra ela e salva pra gravar no MUGEN.');
}
function showSpaceMenu(x, y, row, col) {
  hideCellMenu();
  const menu = document.createElement('div');
  menu.id = 'cellMenu';
  menu.className = 'cell-menu';
  menu.innerHTML = `<button data-act="createCell">Criar casa</button>
    <button data-act="deleteCell" disabled>Apagar casa</button>`;
  document.body.appendChild(menu);
  menu.style.left = Math.min(x, innerWidth - 320) + 'px';
  menu.style.top = Math.min(y, Math.max(8, innerHeight - menu.offsetHeight - 12)) + 'px';
  menu.querySelector('[data-act="createCell"]').addEventListener('click', () => {
    hideCellMenu(); createCellAt(row, col);
  });
}
function attachScreenContext(grid) {
  grid.oncontextmenu = e => {
    if (isDemo || e.target.closest('.cell')) return;
    e.preventDefault();
    const rect = grid.getBoundingClientRect();
    if (motifMode && game.motif && game.system && game.system.localcoord) {
      const sys = game.system, [LW, LH] = sys.localcoord;
      const x = (e.clientX - rect.left) / rect.width * LW;
      const y = (e.clientY - rect.top) / rect.height * LH;
      const col = Math.floor((x - sys.pos[0]) / (sys.cellSize[0] + sys.cellSpacing[0]));
      const row = Math.floor((y - sys.pos[1]) / (sys.cellSize[1] + sys.cellSpacing[1]));
      showSpaceMenu(e.clientX, e.clientY, row, col);
    } else {
      showSpaceMenu(e.clientX, e.clientY, Math.floor((e.clientY - rect.top) / 68),
        Math.floor((e.clientX - rect.left) / 68));
    }
  };
}
function resizeGrid(newRows, newCols) {
  newRows = Math.max(1, Math.min(100, Math.round(newRows) || rows));
  newCols = Math.max(1, Math.min(100, Math.round(newCols) || cols));
  if (newRows === rows && newCols === cols) return;
  mutate(() => {
    const old = game.cells, oldCols = cols;
    const next = [];
    for (let r = 0; r < newRows; r++)
      for (let c = 0; c < newCols; c++)
        next.push((r < rows && c < oldCols && old[r * oldCols + c]) ||
          { type: 'empty', locked: false, comment: '' });
    rows = newRows; cols = newCols; game.cells = next;
    if (game.system) { game.system.rows = rows; game.system.columns = cols; }
    setSingleSelection(Math.min(selected, capacity() - 1));
  }, `Grade ${rows}×${cols}. Salve pra gravar no MUGEN.`);
}
async function save() {
  if (isDemo) { toast('Isso é só o exemplo. Abre seu MUGEN/Ikemen primeiro.'); return; }
  try {
    const r = await window.api.save({
      cells: game.cells.slice(0, capacity()), extraStages: game.extraStages,
      rows, columns: cols, cellSize: game.system && game.system.cellSize,
      pos: game.system && game.system.pos, saveGrid: true,
    });
    dirty = false; render();
    status(`Salvo em ${r.selectPath}`);
    toast('Salvo no MUGEN: select.def e grade no system.def.');
  } catch (err) { toast('Erro ao salvar: ' + (err.message || err)); }
}
$('#btnSave').addEventListener('click', save);
$('#btnBackup').addEventListener('click', async () => {
  if (isDemo) { toast('Abre seu jogo primeiro.'); return; }
  try {
    const r = await window.api.backup();
    toast(r.made.length ? `Backup criado: ${r.made.map(p => p.split(/[\\/]/).pop()).join(' · ')}` : 'Nada pra backup.');
    status(`Backup: ${r.made.join(' · ')}`);
  } catch (err) { toast('Erro no backup: ' + (err.message || err)); }
});


// Drag & drop import: char folder -> chars/ + grade; stage .def/.sff -> stages/ + lista.
const dropOverlay = document.createElement('div');
dropOverlay.id = 'dropOverlay';
dropOverlay.innerHTML = '<div>Solte aqui pra adicionar no jogo<br><small>pasta do char · arquivos .def e .sff da stage</small></div>';
document.body.appendChild(dropOverlay);
document.addEventListener('dragover', e => {
  if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
    e.preventDefault();
    dropOverlay.classList.add('show');
  }
});
document.addEventListener('dragleave', e => {
  if (!e.relatedTarget) dropOverlay.classList.remove('show');
});
document.addEventListener('drop', async e => {
  dropOverlay.classList.remove('show');
  const files = [...(e.dataTransfer ? e.dataTransfer.files : [])];
  if (!files.length) return;
  e.preventDefault();
  if (isDemo) { toast('Abre seu jogo primeiro.'); return; }
  const paths = files.map(f => window.api.pathForFile(f)).filter(Boolean);
  await importDroppedPaths(paths);
});
async function importDroppedPaths(paths) {
  try {
    const r = await window.api.importPaths(paths);
    game.chars = r.allChars; game.stages = r.allStages;
    const added = [];
    mutate(() => {
      for (const folder of r.chars) {
        const c = game.chars.find(x => norm(x.entry) === norm(folder) ||
          norm(x.entry).startsWith(norm(folder) + '/'));
        if (!c) continue;
        if (game.cells.some(cell => cell.type === 'char' && norm(cell.entry) === norm(c.entry))) continue;
        const i = game.cells.findIndex((cell, idx) => idx < capacity() && cell.type === 'empty' && !cell.locked);
        if (i >= 0) {
          game.cells[i] = { type: 'char', entry: c.entry, stages: [], music: '', order: 1,
            includestage: null, exclude: null, boss: null, zoom: null, extraParams: [], locked: false, comment: '' };
          added.push(c.name);
        }
      }
      for (const def of r.stages) {
        const entry = 'stages/' + def;
        if (!game.extraStages.some(x => norm(x) === norm(entry))) {
          game.extraStages.push(entry);
          added.push(def);
        }
      }
    });
    render();
    await save();
    toast(added.length ? `Adicionado no jogo: ${added.join(', ')}` :
      'Importado.' + (r.skipped.length ? ` Já existia: ${r.skipped.join(', ')}` : ''));
  } catch (err) { toast('Erro ao importar: ' + (err.message || err)); }
}

window.importDroppedPaths = importDroppedPaths;
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
  if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') {
    const indices = (selectedCells.size > 1 ? [...selectedCells] : [selected])
      .filter(x => game.cells[x] && game.cells[x].type === 'char' && !game.cells[x].locked);
    if (indices.length)
      mutate(() => {
        for (const x of indices) game.cells[x] = { type: 'empty', locked: false, comment: '' };
        selectedCells = new Set();
      }, indices.length > 1 ? `${indices.length} chars tirados da grade.` : 'Char tirado da grade.');
  } else if (e.key.startsWith('Arrow')) {
    e.preventDefault();
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
    const next = Math.max(0, Math.min(capacity() - 1, selected + d));
    if (e.shiftKey) selectCell(next, e); else setSingleSelection(next);
    renderGrid(); renderInspector();
  }
});

render();
window.api.initial().then(async init => {
  if (init && init.game) {
    const data = await window.api.loadPath(init.game);
    game = data; isDemo = false; libMode = 'select'; unlistedChars = null; soundsData = null; selectedSound = ''; rows = data.system.rows; cols = data.system.columns;
    dirty = false; history = []; future = []; padCells(); setSingleSelection(Math.max(0, Number(init.select) || 0)); render();
    status(`${data.engine} aberto: ${data.chars.length} chars, ${data.stages.length} stages.`);
  }
  if (init && init.testEdit) { // dev-only smoke test against a real game copy
    placeChar(0, init.testEdit);
    game.cells[0].stages = ['stages/kfm.def']; game.cells[0].order = 3; render();
    await save();
  }
  if (init && init.view) switchView(init.view);
  if (init && init.unlisted) $('#libTabUnlisted').click();
  if (init && init.scrollTest) { // dev-only: rola a lista e seleciona uma stage
    const lib = $('#library'); lib.scrollTop = 600;
    await new Promise(r => setTimeout(r, 600));
    const items = document.querySelectorAll('.stage-lib-item');
    if (items[15]) items[15].click();
    await new Promise(r => setTimeout(r, 800));
    const pv = document.querySelector('.stage-detail'); if (pv) pv.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 700, clientY: 300 }));
    await new Promise(r => setTimeout(r, 500));
    const sh = $('#stageShaderBtn'); if (sh) sh.click();
  }
  if (init && init.menu) showCellMenu(760, 360, selected);
  if (init && init.edit) { const fc = game.cells.find(c => c.type === 'char'); if (fc) openCharEditor(fc.entry); }
  if (init && init.importPaths) await importDroppedPaths(init.importPaths.split(';'));
  if (init && init.lang) { currentLang = init.lang; render(); applyLanguage(); }
  if (init && init.theme) { currentTheme = init.theme === 'dark' ? 'dark-gray' : init.theme; applyTheme(); }
  if (init && init.picker) document.querySelector(init.picker === 'theme' ? '#btnTheme' : '#btnLang').click();
}).catch(err => toast(String(err.message || err)));

// ---- Idiomas e temas ----
const I18N = {
  en: {
    'Abrir': 'Open',
    'Alterar': 'Change',
    'Fechar': 'Close',
    'Salvar': 'Save',
    'Recarregar': 'Reload',
    'Idiomas': 'Languages',
    'Temas': 'Themes',
    'Lista de chars': 'Char list',
    'Lista de stages': 'Stage list',
    'Lista de sounds': 'Sound list',
    'Selecionáveis': 'Selectable',
    'Não selecionáveis': 'Not selectable',
    'Buscar char, autor ou pasta…': 'Search char, author or folder…',
    'Buscar stage, autor ou pasta…': 'Search stage, author or folder…',
    'Buscar sound…': 'Search sound…',
    'char aleatório': 'random char',
    'Remover': 'Remove',
    'Apagar casa': 'Delete slot',
    'Criar casa': 'Create slot',
    'RandomSelect': 'RandomSelect',
    'Editar char': 'Edit char',
    'Backup do char': 'Char backup',
    'Salvar char': 'Save char',
    'Editar .def': 'Edit .def',
    'Stage do char': 'Char stage',
    '(stage aleatória)': '(random stage)',
    'Backup do stage': 'Stage backup',
    'Salvar stage': 'Save stage',
    'Sair do stage': 'Exit stage',
    'Shader': 'Shader',
    'Sombra': 'Shadow',
    'Reflexo': 'Reflection',
    'Alterar música': 'Change music',
    'Adicionar': 'Add',
    'nenhum': 'none',
    'Selecione uma música na lista': 'Select a song from the list',
    'Apoie o criador': 'Support the creator',
    'Criado por Shaolin': 'Created by Shaolin',
    'Tema padrão': 'Default theme',
    'Tema escuro': 'Dark theme',
    'Tema claro': 'Light theme',
    'Usar neste char': 'Use for this char',
    'Tirar da lista': 'Remove from list',
    'Adicionar à lista': 'Add to list',
    '↑ Subir': '↑ Move up',
    '↓ Descer': '↓ Move down',
    'Salvar no MugenHook': 'Save to MugenHook',
    'Ativar animated portraits no mugenhook.ini': 'Enable animated portraits in mugenhook.ini',
    'Animação na tela (stance)': 'On-screen animation (stance)',
    'Animação alternativa (P2)': 'Alternate animation (P2)',
    'Animação ao selecionar': 'Select animation',
    'Seleção alternativa (P2)': 'Alternate select (P2)',
    'Posição X na tela': 'Screen X position',
    'Posição Y na tela': 'Screen Y position',
    'Escala da tela X': 'Screen scale X',
    'Escala da tela Y': 'Screen scale Y',
    'Escala do char X': 'Char scale X',
    'Escala do char Y': 'Char scale Y',
    '▶ Ver animação de seleção': '▶ View select animation',
    'Secreto / desbloqueável': 'Secret / unlockable',
    'normal': 'normal',
    'secreto selecionável (hidden=1)': 'secret selectable (hidden=1)',
    'desbloqueável (hidden=2)': 'unlockable (hidden=2)',
    'random até desbloquear (hidden=3)': 'random until unlocked (hidden=3)',
    'Condição pra desbloquear (unlock=)': 'Unlock condition (unlock=)',
    'Adicionar outro char nesta casa': 'Add another char to this slot',
    'Adicionar nesta casa': 'Add to this slot',
    'Portrait grande do char': 'Char big portrait',
    'Portrait do char': 'Char portrait',
    'Animação do char': 'Char animation',
    'Número da animação': 'Animation number',
    'Aplicar portrait / animação': 'Apply portrait / animation',
    'Tirar este char da casa': 'Remove this char from slot',
    'Buscar música…': 'Search music…',
    'Tamanho': 'Size',
    'Posição': 'Position',
    'Resetar portrait': 'Reset portrait',
    'Portrait pequeno': 'Small portrait',
    'Portrait grande': 'Big portrait',
    'Autor': 'Author',
    'desconhecido': 'unknown',
    'Abre seu jogo primeiro.': 'Open your game first.',
    'Jogo fechado.': 'Game closed.',
    'MUGEN recarregado.': 'MUGEN reloaded.',
    'Stage salvo.': 'Stage saved.',
    'Não achei o .def desse char.': "Couldn't find this char's .def.",
    'Não achei o .def desse stage.': "Couldn't find this stage's .def.",
    'Não consegui tocar essa música.': "Couldn't play this song.",
    'Salvo no MUGEN: select.def e grade no system.def.': 'Saved to MUGEN: select.def and grid in system.def.',
    'Casa trancada.': 'Slot locked.',
    'Essa casa tá trancada.': 'This slot is locked.',
    'Tem casa trancada no caminho.': 'There is a locked slot in the way.',
  },
  es: {
    'Abrir': 'Abrir',
    'Alterar': 'Cambiar',
    'Fechar': 'Cerrar',
    'Salvar': 'Guardar',
    'Recarregar': 'Recargar',
    'Idiomas': 'Idiomas',
    'Temas': 'Temas',
    'Lista de chars': 'Lista de chars',
    'Lista de stages': 'Lista de stages',
    'Lista de sounds': 'Lista de sounds',
    'Selecionáveis': 'Seleccionables',
    'Não selecionáveis': 'No seleccionables',
    'Buscar char, autor ou pasta…': 'Buscar char, autor o carpeta…',
    'Buscar stage, autor ou pasta…': 'Buscar stage, autor o carpeta…',
    'Buscar sound…': 'Buscar sound…',
    'char aleatório': 'char aleatorio',
    'Remover': 'Quitar',
    'Apagar casa': 'Borrar casilla',
    'Criar casa': 'Crear casilla',
    'RandomSelect': 'RandomSelect',
    'Editar char': 'Editar char',
    'Backup do char': 'Backup del char',
    'Salvar char': 'Guardar char',
    'Editar .def': 'Editar .def',
    'Stage do char': 'Stage del char',
    '(stage aleatória)': '(stage aleatorio)',
    'Backup do stage': 'Backup del stage',
    'Salvar stage': 'Guardar stage',
    'Sair do stage': 'Salir del stage',
    'Shader': 'Shader',
    'Sombra': 'Sombra',
    'Reflexo': 'Reflejo',
    'Alterar música': 'Cambiar música',
    'Adicionar': 'Añadir',
    'nenhum': 'ninguno',
    'Selecione uma música na lista': 'Selecciona una música de la lista',
    'Apoie o criador': 'Apoya al creador',
    'Criado por Shaolin': 'Creado por Shaolin',
    'Tema padrão': 'Tema predeterminado',
    'Tema escuro': 'Tema oscuro',
    'Tema claro': 'Tema claro',
    'Usar neste char': 'Usar en este char',
    'Tirar da lista': 'Quitar de la lista',
    'Adicionar à lista': 'Añadir a la lista',
    '↑ Subir': '↑ Subir',
    '↓ Descer': '↓ Bajar',
    'Salvar no MugenHook': 'Guardar en MugenHook',
    'Ativar animated portraits no mugenhook.ini': 'Activar animated portraits en mugenhook.ini',
    'Animação na tela (stance)': 'Animación en pantalla (stance)',
    'Animação alternativa (P2)': 'Animación alternativa (P2)',
    'Animação ao selecionar': 'Animación al seleccionar',
    'Seleção alternativa (P2)': 'Selección alternativa (P2)',
    'Posição X na tela': 'Posición X en pantalla',
    'Posição Y na tela': 'Posición Y en pantalla',
    'Escala da tela X': 'Escala de pantalla X',
    'Escala da tela Y': 'Escala de pantalla Y',
    'Escala do char X': 'Escala del char X',
    'Escala do char Y': 'Escala del char Y',
    '▶ Ver animação de seleção': '▶ Ver animación de selección',
    'Secreto / desbloqueável': 'Secreto / desbloqueable',
    'normal': 'normal',
    'secreto selecionável (hidden=1)': 'secreto seleccionable (hidden=1)',
    'desbloqueável (hidden=2)': 'desbloqueable (hidden=2)',
    'random até desbloquear (hidden=3)': 'random hasta desbloquear (hidden=3)',
    'Condição pra desbloquear (unlock=)': 'Condición para desbloquear (unlock=)',
    'Adicionar outro char nesta casa': 'Añadir otro char a esta casilla',
    'Adicionar nesta casa': 'Añadir a esta casilla',
    'Portrait grande do char': 'Portrait grande del char',
    'Portrait do char': 'Portrait del char',
    'Animação do char': 'Animación del char',
    'Número da animação': 'Número de la animación',
    'Aplicar portrait / animação': 'Aplicar portrait / animación',
    'Tirar este char da casa': 'Quitar este char de la casilla',
    'Buscar música…': 'Buscar música…',
    'Tamanho': 'Tamaño',
    'Posição': 'Posición',
    'Resetar portrait': 'Restablecer portrait',
    'Portrait pequeno': 'Portrait pequeño',
    'Portrait grande': 'Portrait grande',
    'Autor': 'Autor',
    'desconhecido': 'desconocido',
    'Abre seu jogo primeiro.': 'Abre tu juego primero.',
    'Jogo fechado.': 'Juego cerrado.',
    'MUGEN recarregado.': 'MUGEN recargado.',
    'Stage salvo.': 'Stage guardado.',
    'Não achei o .def desse char.': 'No encontré el .def de este char.',
    'Não achei o .def desse stage.': 'No encontré el .def de este stage.',
    'Não consegui tocar essa música.': 'No pude reproducir esta música.',
    'Salvo no MUGEN: select.def e grade no system.def.': 'Guardado en MUGEN: select.def y cuadrícula en system.def.',
    'Casa trancada.': 'Casilla bloqueada.',
    'Essa casa tá trancada.': 'Esta casilla está bloqueada.',
    'Tem casa trancada no caminho.': 'Hay una casilla bloqueada en el camino.',
  },
  ja: {
    'Abrir': '開く',
    'Alterar': '変更',
    'Fechar': '閉じる',
    'Salvar': '保存',
    'Recarregar': '再読み込み',
    'Idiomas': '言語',
    'Temas': 'テーマ',
    'Lista de chars': 'chars一覧',
    'Lista de stages': 'stages一覧',
    'Lista de sounds': 'sounds一覧',
    'Selecionáveis': '選択可能',
    'Não selecionáveis': '選択不可',
    'Buscar char, autor ou pasta…': 'char・作者・フォルダ検索…',
    'Buscar stage, autor ou pasta…': 'stage・作者・フォルダ検索…',
    'Buscar sound…': 'sound検索…',
    'char aleatório': 'ランダムchar',
    'Remover': '外す',
    'Apagar casa': 'マスを削除',
    'Criar casa': 'マスを作成',
    'RandomSelect': 'RandomSelect',
    'Editar char': 'char編集',
    'Backup do char': 'charのバックアップ',
    'Salvar char': 'charを保存',
    'Editar .def': '.def 編集',
    'Stage do char': 'charのstage',
    '(stage aleatória)': '(ランダムstage)',
    'Backup do stage': 'stageのバックアップ',
    'Salvar stage': 'stageを保存',
    'Sair do stage': 'stageを閉じる',
    'Shader': 'Shader',
    'Sombra': '影',
    'Reflexo': '反射',
    'Alterar música': '音楽を変更',
    'Adicionar': '追加',
    'nenhum': 'なし',
    'Selecione uma música na lista': 'リストから音楽を選択',
    'Apoie o criador': '制作者を支援',
    'Criado por Shaolin': 'Created by Shaolin',
    'Tema padrão': 'デフォルトテーマ',
    'Tema escuro': 'ダークテーマ',
    'Tema claro': 'ライトテーマ',
    'Usar neste char': 'このcharに使う',
    'Tirar da lista': '一覧から外す',
    'Adicionar à lista': '一覧に追加',
    '↑ Subir': '↑ 上へ',
    '↓ Descer': '↓ 下へ',
    'Salvar no MugenHook': 'MugenHookに保存',
    'Ativar animated portraits no mugenhook.ini': 'mugenhook.iniでanimated portraitsを有効化',
    'Animação na tela (stance)': '画面アニメーション (stance)',
    'Animação alternativa (P2)': '代替アニメーション (P2)',
    'Animação ao selecionar': '選択アニメーション',
    'Seleção alternativa (P2)': '代替選択 (P2)',
    'Posição X na tela': '画面X位置',
    'Posição Y na tela': '画面Y位置',
    'Escala da tela X': '画面スケールX',
    'Escala da tela Y': '画面スケールY',
    'Escala do char X': 'charスケールX',
    'Escala do char Y': 'charスケールY',
    '▶ Ver animação de seleção': '▶ 選択アニメーションを見る',
    'Secreto / desbloqueável': '秘密 / 解放可能',
    'normal': '通常',
    'secreto selecionável (hidden=1)': '秘密で選択可能 (hidden=1)',
    'desbloqueável (hidden=2)': '解放可能 (hidden=2)',
    'random até desbloquear (hidden=3)': '解放までrandom (hidden=3)',
    'Condição pra desbloquear (unlock=)': '解放条件 (unlock=)',
    'Adicionar outro char nesta casa': 'このマスに別のcharを追加',
    'Adicionar nesta casa': 'このマスに追加',
    'Portrait grande do char': 'charの大portrait',
    'Portrait do char': 'charのportrait',
    'Animação do char': 'charのアニメーション',
    'Número da animação': 'アニメーション番号',
    'Aplicar portrait / animação': 'portrait / アニメーションを適用',
    'Tirar este char da casa': 'このcharをマスから外す',
    'Buscar música…': '音楽検索…',
    'Tamanho': 'サイズ',
    'Posição': '位置',
    'Resetar portrait': 'portraitをリセット',
    'Portrait pequeno': '小portrait',
    'Portrait grande': '大portrait',
    'Autor': '作者',
    'desconhecido': '不明',
    'Abre seu jogo primeiro.': 'まずゲームを開いてください。',
    'Jogo fechado.': 'ゲームを閉じました。',
    'MUGEN recarregado.': 'MUGENを再読み込みしました。',
    'Stage salvo.': 'stageを保存しました。',
    'Não achei o .def desse char.': 'このcharの.defが見つかりません。',
    'Não achei o .def desse stage.': 'このstageの.defが見つかりません。',
    'Não consegui tocar essa música.': 'この音楽を再生できませんでした。',
    'Salvo no MUGEN: select.def e grade no system.def.': 'MUGENに保存しました: select.defとsystem.defのグリッド。',
    'Casa trancada.': 'マスがロックされています。',
    'Essa casa tá trancada.': 'このマスはロックされています。',
    'Tem casa trancada no caminho.': '途中にロックされたマスがあります。',
  },
  fr: {
    "Abrir": "Ouvrir",
    "Alterar": "Changer",
    "Fechar": "Fermer",
    "Salvar": "Enregistrer",
    "Recarregar": "Recharger",
    "Idiomas": "Langues",
    "Temas": "Thèmes",
    "Lista de chars": "Liste de chars",
    "Lista de stages": "Liste de stages",
    "Lista de sounds": "Liste de sounds",
    "Selecionáveis": "Sélectionnables",
    "Não selecionáveis": "Non sélectionnables",
    "Buscar char, autor ou pasta…": "Chercher char, auteur ou dossier…",
    "Buscar stage, autor ou pasta…": "Chercher stage, auteur ou dossier…",
    "Buscar sound…": "Chercher sound…",
    "char aleatório": "char aléatoire",
    "Remover": "Retirer",
    "Apagar casa": "Supprimer la case",
    "Criar casa": "Créer une case",
    "RandomSelect": "RandomSelect",
    "Editar char": "Éditer le char",
    "Backup do char": "Backup du char",
    "Salvar char": "Enregistrer le char",
    "Editar .def": "Éditer .def",
    "Stage do char": "Stage du char",
    "(stage aleatória)": "(stage aléatoire)",
    "Backup do stage": "Backup du stage",
    "Salvar stage": "Enregistrer le stage",
    "Sair do stage": "Quitter le stage",
    "Shader": "Shader",
    "Sombra": "Ombre",
    "Reflexo": "Reflet",
    "Alterar música": "Changer la musique",
    "Adicionar": "Ajouter",
    "nenhum": "aucun",
    "Selecione uma música na lista": "Choisissez une musique dans la liste",
    "Apoie o criador": "Soutenez le créateur",
    "Criado por Shaolin": "Créé par Shaolin",
    "Tema padrão": "Thème par défaut",
    "Tema escuro": "Thème sombre",
    "Tema claro": "Thème clair",
    "Usar neste char": "Utiliser pour ce char",
    "Tirar da lista": "Retirer de la liste",
    "Adicionar à lista": "Ajouter à la liste",
    "↑ Subir": "↑ Monter",
    "↓ Descer": "↓ Descendre",
    "Salvar no MugenHook": "Enregistrer dans MugenHook",
    "Ativar animated portraits no mugenhook.ini": "Activer les animated portraits dans mugenhook.ini",
    "Animação na tela (stance)": "Animation à l’écran (stance)",
    "Animação alternativa (P2)": "Animation alternative (P2)",
    "Animação ao selecionar": "Animation de sélection",
    "Seleção alternativa (P2)": "Sélection alternative (P2)",
    "Posição X na tela": "Position X à l’écran",
    "Posição Y na tela": "Position Y à l’écran",
    "Escala da tela X": "Échelle écran X",
    "Escala da tela Y": "Échelle écran Y",
    "Escala do char X": "Échelle char X",
    "Escala do char Y": "Échelle char Y",
    "▶ Ver animação de seleção": "▶ Voir l’animation de sélection",
    "Secreto / desbloqueável": "Secret / déblocable",
    "normal": "normal",
    "secreto selecionável (hidden=1)": "secret sélectionnable (hidden=1)",
    "desbloqueável (hidden=2)": "déblocable (hidden=2)",
    "random até desbloquear (hidden=3)": "random jusqu’au déblocage (hidden=3)",
    "Condição pra desbloquear (unlock=)": "Condition de déblocage (unlock=)",
    "Adicionar outro char nesta casa": "Ajouter un autre char dans cette case",
    "Adicionar nesta casa": "Ajouter dans cette case",
    "Portrait grande do char": "Grand portrait du char",
    "Portrait do char": "Portrait du char",
    "Animação do char": "Animation du char",
    "Número da animação": "Numéro d’animation",
    "Aplicar portrait / animação": "Appliquer portrait / animation",
    "Tirar este char da casa": "Retirer ce char de la case",
    "Buscar música…": "Chercher une musique…",
    "Tamanho": "Taille",
    "Posição": "Position",
    "Resetar portrait": "Réinitialiser le portrait",
    "Portrait pequeno": "Petit portrait",
    "Portrait grande": "Grand portrait",
    "Autor": "Auteur",
    "desconhecido": "inconnu",
    "Abre seu jogo primeiro.": "Ouvrez d’abord votre jeu.",
    "Jogo fechado.": "Jeu fermé.",
    "MUGEN recarregado.": "MUGEN rechargé.",
    "Stage salvo.": "Stage enregistré.",
    "Não achei o .def desse char.": ".def de ce char introuvable.",
    "Não achei o .def desse stage.": ".def de ce stage introuvable.",
    "Não consegui tocar essa música.": "Impossible de jouer cette musique.",
    "Salvo no MUGEN: select.def e grade no system.def.": "Enregistré dans MUGEN : select.def et grille dans system.def.",
    "Casa trancada.": "Case verrouillée.",
    "Essa casa tá trancada.": "Cette case est verrouillée.",
    "Tem casa trancada no caminho.": "Une case verrouillée bloque le chemin.",
  },
  de: {
    "Abrir": "Öffnen",
    "Alterar": "Ändern",
    "Fechar": "Schließen",
    "Salvar": "Speichern",
    "Recarregar": "Neu laden",
    "Idiomas": "Sprachen",
    "Temas": "Designs",
    "Lista de chars": "Char-Liste",
    "Lista de stages": "Stage-Liste",
    "Lista de sounds": "Sound-Liste",
    "Selecionáveis": "Auswählbar",
    "Não selecionáveis": "Nicht auswählbar",
    "Buscar char, autor ou pasta…": "Char, Autor oder Ordner suchen…",
    "Buscar stage, autor ou pasta…": "Stage, Autor oder Ordner suchen…",
    "Buscar sound…": "Sound suchen…",
    "char aleatório": "zufälliger Char",
    "Remover": "Entfernen",
    "Apagar casa": "Feld löschen",
    "Criar casa": "Feld erstellen",
    "RandomSelect": "RandomSelect",
    "Editar char": "Char bearbeiten",
    "Backup do char": "Char-Backup",
    "Salvar char": "Char speichern",
    "Editar .def": ".def bearbeiten",
    "Stage do char": "Stage des Chars",
    "(stage aleatória)": "(zufällige Stage)",
    "Backup do stage": "Stage-Backup",
    "Salvar stage": "Stage speichern",
    "Sair do stage": "Stage verlassen",
    "Shader": "Shader",
    "Sombra": "Schatten",
    "Reflexo": "Spiegelung",
    "Alterar música": "Musik ändern",
    "Adicionar": "Hinzufügen",
    "nenhum": "keine",
    "Selecione uma música na lista": "Wähle ein Lied aus der Liste",
    "Apoie o criador": "Unterstütze den Ersteller",
    "Criado por Shaolin": "Erstellt von Shaolin",
    "Tema padrão": "Standarddesign",
    "Tema escuro": "Dunkles Design",
    "Tema claro": "Helles Design",
    "Usar neste char": "Für diesen Char verwenden",
    "Tirar da lista": "Aus Liste entfernen",
    "Adicionar à lista": "Zur Liste hinzufügen",
    "↑ Subir": "↑ Nach oben",
    "↓ Descer": "↓ Nach unten",
    "Salvar no MugenHook": "In MugenHook speichern",
    "Ativar animated portraits no mugenhook.ini": "Animated Portraits in mugenhook.ini aktivieren",
    "Animação na tela (stance)": "Animation auf dem Bildschirm (Stance)",
    "Animação alternativa (P2)": "Alternative Animation (P2)",
    "Animação ao selecionar": "Auswahlanimation",
    "Seleção alternativa (P2)": "Alternative Auswahl (P2)",
    "Posição X na tela": "Bildschirmposition X",
    "Posição Y na tela": "Bildschirmposition Y",
    "Escala da tela X": "Bildschirm-Skalierung X",
    "Escala da tela Y": "Bildschirm-Skalierung Y",
    "Escala do char X": "Char-Skalierung X",
    "Escala do char Y": "Char-Skalierung Y",
    "▶ Ver animação de seleção": "▶ Auswahlanimation ansehen",
    "Secreto / desbloqueável": "Geheim / freischaltbar",
    "normal": "normal",
    "secreto selecionável (hidden=1)": "geheim auswählbar (hidden=1)",
    "desbloqueável (hidden=2)": "freischaltbar (hidden=2)",
    "random até desbloquear (hidden=3)": "Random bis freigeschaltet (hidden=3)",
    "Condição pra desbloquear (unlock=)": "Freischaltbedingung (unlock=)",
    "Adicionar outro char nesta casa": "Weiteren Char in dieses Feld",
    "Adicionar nesta casa": "In dieses Feld hinzufügen",
    "Portrait grande do char": "Großes Char-Portrait",
    "Portrait do char": "Char-Portrait",
    "Animação do char": "Char-Animation",
    "Número da animação": "Animationsnummer",
    "Aplicar portrait / animação": "Portrait / Animation anwenden",
    "Tirar este char da casa": "Diesen Char aus dem Feld entfernen",
    "Buscar música…": "Musik suchen…",
    "Tamanho": "Größe",
    "Posição": "Position",
    "Resetar portrait": "Portrait zurücksetzen",
    "Portrait pequeno": "Kleines Portrait",
    "Portrait grande": "Großes Portrait",
    "Autor": "Autor",
    "desconhecido": "unbekannt",
    "Abre seu jogo primeiro.": "Öffne zuerst dein Spiel.",
    "Jogo fechado.": "Spiel geschlossen.",
    "MUGEN recarregado.": "MUGEN neu geladen.",
    "Stage salvo.": "Stage gespeichert.",
    "Não achei o .def desse char.": ".def dieses Chars nicht gefunden.",
    "Não achei o .def desse stage.": ".def dieser Stage nicht gefunden.",
    "Não consegui tocar essa música.": "Dieses Lied konnte nicht abgespielt werden.",
    "Salvo no MUGEN: select.def e grade no system.def.": "In MUGEN gespeichert: select.def und Raster in system.def.",
    "Casa trancada.": "Feld gesperrt.",
    "Essa casa tá trancada.": "Dieses Feld ist gesperrt.",
    "Tem casa trancada no caminho.": "Ein gesperrtes Feld ist im Weg.",
  },
  it: {
    "Abrir": "Apri",
    "Alterar": "Cambia",
    "Fechar": "Chiudi",
    "Salvar": "Salva",
    "Recarregar": "Ricarica",
    "Idiomas": "Lingue",
    "Temas": "Temi",
    "Lista de chars": "Lista char",
    "Lista de stages": "Lista stage",
    "Lista de sounds": "Lista sound",
    "Selecionáveis": "Selezionabili",
    "Não selecionáveis": "Non selezionabili",
    "Buscar char, autor ou pasta…": "Cerca char, autore o cartella…",
    "Buscar stage, autor ou pasta…": "Cerca stage, autore o cartella…",
    "Buscar sound…": "Cerca sound…",
    "char aleatório": "char casuale",
    "Remover": "Rimuovi",
    "Apagar casa": "Elimina casella",
    "Criar casa": "Crea casella",
    "RandomSelect": "RandomSelect",
    "Editar char": "Modifica char",
    "Backup do char": "Backup del char",
    "Salvar char": "Salva char",
    "Editar .def": "Modifica .def",
    "Stage do char": "Stage del char",
    "(stage aleatória)": "(stage casuale)",
    "Backup do stage": "Backup dello stage",
    "Salvar stage": "Salva stage",
    "Sair do stage": "Esci dallo stage",
    "Shader": "Shader",
    "Sombra": "Ombra",
    "Reflexo": "Riflesso",
    "Alterar música": "Cambia musica",
    "Adicionar": "Aggiungi",
    "nenhum": "nessuno",
    "Selecione uma música na lista": "Seleziona una musica dalla lista",
    "Apoie o criador": "Sostieni il creatore",
    "Criado por Shaolin": "Creato da Shaolin",
    "Tema padrão": "Tema predefinito",
    "Tema escuro": "Tema scuro",
    "Tema claro": "Tema chiaro",
    "Usar neste char": "Usa per questo char",
    "Tirar da lista": "Rimuovi dalla lista",
    "Adicionar à lista": "Aggiungi alla lista",
    "↑ Subir": "↑ Su",
    "↓ Descer": "↓ Giù",
    "Salvar no MugenHook": "Salva in MugenHook",
    "Ativar animated portraits no mugenhook.ini": "Attiva animated portraits in mugenhook.ini",
    "Animação na tela (stance)": "Animazione a schermo (stance)",
    "Animação alternativa (P2)": "Animazione alternativa (P2)",
    "Animação ao selecionar": "Animazione di selezione",
    "Seleção alternativa (P2)": "Selezione alternativa (P2)",
    "Posição X na tela": "Posizione X a schermo",
    "Posição Y na tela": "Posizione Y a schermo",
    "Escala da tela X": "Scala schermo X",
    "Escala da tela Y": "Scala schermo Y",
    "Escala do char X": "Scala char X",
    "Escala do char Y": "Scala char Y",
    "▶ Ver animação de seleção": "▶ Vedi animazione di selezione",
    "Secreto / desbloqueável": "Segreto / sbloccabile",
    "normal": "normale",
    "secreto selecionável (hidden=1)": "segreto selezionabile (hidden=1)",
    "desbloqueável (hidden=2)": "sbloccabile (hidden=2)",
    "random até desbloquear (hidden=3)": "random finché non sbloccato (hidden=3)",
    "Condição pra desbloquear (unlock=)": "Condizione di sblocco (unlock=)",
    "Adicionar outro char nesta casa": "Aggiungi un altro char in questa casella",
    "Adicionar nesta casa": "Aggiungi in questa casella",
    "Portrait grande do char": "Portrait grande del char",
    "Portrait do char": "Portrait del char",
    "Animação do char": "Animazione del char",
    "Número da animação": "Numero animazione",
    "Aplicar portrait / animação": "Applica portrait / animazione",
    "Tirar este char da casa": "Rimuovi questo char dalla casella",
    "Buscar música…": "Cerca musica…",
    "Tamanho": "Dimensione",
    "Posição": "Posizione",
    "Resetar portrait": "Reset portrait",
    "Portrait pequeno": "Portrait piccolo",
    "Portrait grande": "Portrait grande",
    "Autor": "Autore",
    "desconhecido": "sconosciuto",
    "Abre seu jogo primeiro.": "Apri prima il tuo gioco.",
    "Jogo fechado.": "Gioco chiuso.",
    "MUGEN recarregado.": "MUGEN ricaricato.",
    "Stage salvo.": "Stage salvato.",
    "Não achei o .def desse char.": "Non trovo il .def di questo char.",
    "Não achei o .def desse stage.": "Non trovo il .def di questo stage.",
    "Não consegui tocar essa música.": "Non riesco a riprodurre questa musica.",
    "Salvo no MUGEN: select.def e grade no system.def.": "Salvato in MUGEN: select.def e griglia in system.def.",
    "Casa trancada.": "Casella bloccata.",
    "Essa casa tá trancada.": "Questa casella è bloccata.",
    "Tem casa trancada no caminho.": "C’è una casella bloccata in mezzo.",
  },
  ko: {
    "Abrir": "열기",
    "Alterar": "변경",
    "Fechar": "닫기",
    "Salvar": "저장",
    "Recarregar": "새로고침",
    "Idiomas": "언어",
    "Temas": "테마",
    "Lista de chars": "char 목록",
    "Lista de stages": "stage 목록",
    "Lista de sounds": "sound 목록",
    "Selecionáveis": "선택 가능",
    "Não selecionáveis": "선택 불가",
    "Buscar char, autor ou pasta…": "char, 제작자 또는 폴더 검색…",
    "Buscar stage, autor ou pasta…": "stage, 제작자 또는 폴더 검색…",
    "Buscar sound…": "sound 검색…",
    "char aleatório": "랜덤 char",
    "Remover": "제거",
    "Apagar casa": "칸 삭제",
    "Criar casa": "칸 만들기",
    "RandomSelect": "RandomSelect",
    "Editar char": "char 편집",
    "Backup do char": "char 백업",
    "Salvar char": "char 저장",
    "Editar .def": ".def 편집",
    "Stage do char": "char의 stage",
    "(stage aleatória)": "(랜덤 stage)",
    "Backup do stage": "stage 백업",
    "Salvar stage": "stage 저장",
    "Sair do stage": "stage 나가기",
    "Shader": "Shader",
    "Sombra": "그림자",
    "Reflexo": "반사",
    "Alterar música": "음악 변경",
    "Adicionar": "추가",
    "nenhum": "없음",
    "Selecione uma música na lista": "목록에서 음악을 선택하세요",
    "Apoie o criador": "제작자 후원",
    "Criado por Shaolin": "Shaolin 제작",
    "Tema padrão": "기본 테마",
    "Tema escuro": "어두운 테마",
    "Tema claro": "밝은 테마",
    "Usar neste char": "이 char에 사용",
    "Tirar da lista": "목록에서 제거",
    "Adicionar à lista": "목록에 추가",
    "↑ Subir": "↑ 위로",
    "↓ Descer": "↓ 아래로",
    "Salvar no MugenHook": "MugenHook에 저장",
    "Ativar animated portraits no mugenhook.ini": "mugenhook.ini에서 animated portraits 활성화",
    "Animação na tela (stance)": "화면 애니메이션 (stance)",
    "Animação alternativa (P2)": "대체 애니메이션 (P2)",
    "Animação ao selecionar": "선택 애니메이션",
    "Seleção alternativa (P2)": "대체 선택 (P2)",
    "Posição X na tela": "화면 X 위치",
    "Posição Y na tela": "화면 Y 위치",
    "Escala da tela X": "화면 배율 X",
    "Escala da tela Y": "화면 배율 Y",
    "Escala do char X": "char 배율 X",
    "Escala do char Y": "char 배율 Y",
    "▶ Ver animação de seleção": "▶ 선택 애니메이션 보기",
    "Secreto / desbloqueável": "비밀 / 잠금 해제 가능",
    "normal": "일반",
    "secreto selecionável (hidden=1)": "비밀 선택 가능 (hidden=1)",
    "desbloqueável (hidden=2)": "잠금 해제 가능 (hidden=2)",
    "random até desbloquear (hidden=3)": "해제 전까지 랜덤 (hidden=3)",
    "Condição pra desbloquear (unlock=)": "잠금 해제 조건 (unlock=)",
    "Adicionar outro char nesta casa": "이 칸에 다른 char 추가",
    "Adicionar nesta casa": "이 칸에 추가",
    "Portrait grande do char": "char 큰 portrait",
    "Portrait do char": "char portrait",
    "Animação do char": "char 애니메이션",
    "Número da animação": "애니메이션 번호",
    "Aplicar portrait / animação": "portrait / 애니메이션 적용",
    "Tirar este char da casa": "이 char를 칸에서 제거",
    "Buscar música…": "음악 검색…",
    "Tamanho": "크기",
    "Posição": "위치",
    "Resetar portrait": "portrait 초기화",
    "Portrait pequeno": "작은 portrait",
    "Portrait grande": "큰 portrait",
    "Autor": "제작자",
    "desconhecido": "알 수 없음",
    "Abre seu jogo primeiro.": "먼저 게임을 여세요.",
    "Jogo fechado.": "게임이 닫혔습니다.",
    "MUGEN recarregado.": "MUGEN 새로고침 완료.",
    "Stage salvo.": "stage 저장 완료.",
    "Não achei o .def desse char.": "이 char의 .def를 찾을 수 없습니다.",
    "Não achei o .def desse stage.": "이 stage의 .def를 찾을 수 없습니다.",
    "Não consegui tocar essa música.": "이 음악을 재생할 수 없습니다.",
    "Salvo no MUGEN: select.def e grade no system.def.": "MUGEN에 저장됨: select.def와 system.def의 그리드.",
    "Casa trancada.": "칸이 잠겼습니다.",
    "Essa casa tá trancada.": "이 칸은 잠겼습니다.",
    "Tem casa trancada no caminho.": "잠긴 칸이 길을 막고 있습니다.",
  },
  zh: {
    "Abrir": "打开",
    "Alterar": "更改",
    "Fechar": "关闭",
    "Salvar": "保存",
    "Recarregar": "重新加载",
    "Idiomas": "语言",
    "Temas": "主题",
    "Lista de chars": "char 列表",
    "Lista de stages": "stage 列表",
    "Lista de sounds": "sound 列表",
    "Selecionáveis": "可选",
    "Não selecionáveis": "不可选",
    "Buscar char, autor ou pasta…": "搜索 char、作者或文件夹…",
    "Buscar stage, autor ou pasta…": "搜索 stage、作者或文件夹…",
    "Buscar sound…": "搜索 sound…",
    "char aleatório": "随机 char",
    "Remover": "移除",
    "Apagar casa": "删除格子",
    "Criar casa": "创建格子",
    "RandomSelect": "RandomSelect",
    "Editar char": "编辑 char",
    "Backup do char": "char 备份",
    "Salvar char": "保存 char",
    "Editar .def": "编辑 .def",
    "Stage do char": "char 的 stage",
    "(stage aleatória)": "（随机 stage）",
    "Backup do stage": "stage 备份",
    "Salvar stage": "保存 stage",
    "Sair do stage": "退出 stage",
    "Shader": "Shader",
    "Sombra": "阴影",
    "Reflexo": "反射",
    "Alterar música": "更改音乐",
    "Adicionar": "添加",
    "nenhum": "无",
    "Selecione uma música na lista": "从列表中选择一首音乐",
    "Apoie o criador": "支持创作者",
    "Criado por Shaolin": "由 Shaolin 制作",
    "Tema padrão": "默认主题",
    "Tema escuro": "深色主题",
    "Tema claro": "浅色主题",
    "Usar neste char": "用于此 char",
    "Tirar da lista": "从列表移除",
    "Adicionar à lista": "添加到列表",
    "↑ Subir": "↑ 上移",
    "↓ Descer": "↓ 下移",
    "Salvar no MugenHook": "保存到 MugenHook",
    "Ativar animated portraits no mugenhook.ini": "在 mugenhook.ini 中启用 animated portraits",
    "Animação na tela (stance)": "屏幕动画（stance）",
    "Animação alternativa (P2)": "替代动画（P2）",
    "Animação ao selecionar": "选择动画",
    "Seleção alternativa (P2)": "替代选择（P2）",
    "Posição X na tela": "屏幕 X 位置",
    "Posição Y na tela": "屏幕 Y 位置",
    "Escala da tela X": "屏幕缩放 X",
    "Escala da tela Y": "屏幕缩放 Y",
    "Escala do char X": "char 缩放 X",
    "Escala do char Y": "char 缩放 Y",
    "▶ Ver animação de seleção": "▶ 查看选择动画",
    "Secreto / desbloqueável": "隐藏 / 可解锁",
    "normal": "普通",
    "secreto selecionável (hidden=1)": "隐藏可选（hidden=1）",
    "desbloqueável (hidden=2)": "可解锁（hidden=2）",
    "random até desbloquear (hidden=3)": "解锁前随机（hidden=3）",
    "Condição pra desbloquear (unlock=)": "解锁条件（unlock=）",
    "Adicionar outro char nesta casa": "在此格添加另一个 char",
    "Adicionar nesta casa": "添加到此格",
    "Portrait grande do char": "char 大 portrait",
    "Portrait do char": "char portrait",
    "Animação do char": "char 动画",
    "Número da animação": "动画编号",
    "Aplicar portrait / animação": "应用 portrait / 动画",
    "Tirar este char da casa": "将此 char 移出格子",
    "Buscar música…": "搜索音乐…",
    "Tamanho": "大小",
    "Posição": "位置",
    "Resetar portrait": "重置 portrait",
    "Portrait pequeno": "小 portrait",
    "Portrait grande": "大 portrait",
    "Autor": "作者",
    "desconhecido": "未知",
    "Abre seu jogo primeiro.": "请先打开你的游戏。",
    "Jogo fechado.": "游戏已关闭。",
    "MUGEN recarregado.": "MUGEN 已重新加载。",
    "Stage salvo.": "stage 已保存。",
    "Não achei o .def desse char.": "找不到此 char 的 .def。",
    "Não achei o .def desse stage.": "找不到此 stage 的 .def。",
    "Não consegui tocar essa música.": "无法播放这首音乐。",
    "Salvo no MUGEN: select.def e grade no system.def.": "已保存到 MUGEN：select.def 和 system.def 中的网格。",
    "Casa trancada.": "格子已锁定。",
    "Essa casa tá trancada.": "此格已锁定。",
    "Tem casa trancada no caminho.": "有锁定的格子挡路。",
  },
  ru: {
    "Abrir": "Открыть",
    "Alterar": "Изменить",
    "Fechar": "Закрыть",
    "Salvar": "Сохранить",
    "Recarregar": "Перезагрузить",
    "Idiomas": "Языки",
    "Temas": "Темы",
    "Lista de chars": "Список chars",
    "Lista de stages": "Список stages",
    "Lista de sounds": "Список sounds",
    "Selecionáveis": "Выбираемые",
    "Não selecionáveis": "Не выбираемые",
    "Buscar char, autor ou pasta…": "Поиск char, автора или папки…",
    "Buscar stage, autor ou pasta…": "Поиск stage, автора или папки…",
    "Buscar sound…": "Поиск sound…",
    "char aleatório": "случайный char",
    "Remover": "Убрать",
    "Apagar casa": "Удалить ячейку",
    "Criar casa": "Создать ячейку",
    "RandomSelect": "RandomSelect",
    "Editar char": "Редактировать char",
    "Backup do char": "Бэкап char",
    "Salvar char": "Сохранить char",
    "Editar .def": "Редактировать .def",
    "Stage do char": "Stage char",
    "(stage aleatória)": "(случайный stage)",
    "Backup do stage": "Бэкап stage",
    "Salvar stage": "Сохранить stage",
    "Sair do stage": "Выйти из stage",
    "Shader": "Shader",
    "Sombra": "Тень",
    "Reflexo": "Отражение",
    "Alterar música": "Сменить музыку",
    "Adicionar": "Добавить",
    "nenhum": "нет",
    "Selecione uma música na lista": "Выберите музыку из списка",
    "Apoie o criador": "Поддержите создателя",
    "Criado por Shaolin": "Создано Shaolin",
    "Tema padrão": "Тема по умолчанию",
    "Tema escuro": "Тёмная тема",
    "Tema claro": "Светлая тема",
    "Usar neste char": "Использовать для этого char",
    "Tirar da lista": "Убрать из списка",
    "Adicionar à lista": "Добавить в список",
    "↑ Subir": "↑ Вверх",
    "↓ Descer": "↓ Вниз",
    "Salvar no MugenHook": "Сохранить в MugenHook",
    "Ativar animated portraits no mugenhook.ini": "Включить animated portraits в mugenhook.ini",
    "Animação na tela (stance)": "Анимация на экране (stance)",
    "Animação alternativa (P2)": "Альтернативная анимация (P2)",
    "Animação ao selecionar": "Анимация выбора",
    "Seleção alternativa (P2)": "Альтернативный выбор (P2)",
    "Posição X na tela": "Позиция X на экране",
    "Posição Y na tela": "Позиция Y на экране",
    "Escala da tela X": "Масштаб экрана X",
    "Escala da tela Y": "Масштаб экрана Y",
    "Escala do char X": "Масштаб char X",
    "Escala do char Y": "Масштаб char Y",
    "▶ Ver animação de seleção": "▶ Посмотреть анимацию выбора",
    "Secreto / desbloqueável": "Секретный / открываемый",
    "normal": "обычный",
    "secreto selecionável (hidden=1)": "секретный выбираемый (hidden=1)",
    "desbloqueável (hidden=2)": "открываемый (hidden=2)",
    "random até desbloquear (hidden=3)": "random до открытия (hidden=3)",
    "Condição pra desbloquear (unlock=)": "Условие открытия (unlock=)",
    "Adicionar outro char nesta casa": "Добавить другого char в эту ячейку",
    "Adicionar nesta casa": "Добавить в эту ячейку",
    "Portrait grande do char": "Большой portrait char",
    "Portrait do char": "Portrait char",
    "Animação do char": "Анимация char",
    "Número da animação": "Номер анимации",
    "Aplicar portrait / animação": "Применить portrait / анимацию",
    "Tirar este char da casa": "Убрать этого char из ячейки",
    "Buscar música…": "Поиск музыки…",
    "Tamanho": "Размер",
    "Posição": "Позиция",
    "Resetar portrait": "Сбросить portrait",
    "Portrait pequeno": "Маленький portrait",
    "Portrait grande": "Большой portrait",
    "Autor": "Автор",
    "desconhecido": "неизвестен",
    "Abre seu jogo primeiro.": "Сначала откройте игру.",
    "Jogo fechado.": "Игра закрыта.",
    "MUGEN recarregado.": "MUGEN перезагружен.",
    "Stage salvo.": "Stage сохранён.",
    "Não achei o .def desse char.": "Не нашёл .def этого char.",
    "Não achei o .def desse stage.": "Не нашёл .def этого stage.",
    "Não consegui tocar essa música.": "Не удалось воспроизвести эту музыку.",
    "Salvo no MUGEN: select.def e grade no system.def.": "Сохранено в MUGEN: select.def и сетка в system.def.",
    "Casa trancada.": "Ячейка заблокирована.",
    "Essa casa tá trancada.": "Эта ячейка заблокирована.",
    "Tem casa trancada no caminho.": "Заблокированная ячейка на пути.",
  }
};
currentLang = localStorage.getItem('mugenmod-lang') || 'pt';
const origText = new WeakMap();
function translateNode(node) {
  const dict = I18N[currentLang] || {};
  if (!origText.has(node)) origText.set(node, node.nodeValue);
  const orig = origText.get(node);
  const trimmed = orig.trim();
  const bare = trimmed.replace(/^[●•]\s*/, '');
  if (dict[trimmed]) node.nodeValue = orig.replace(trimmed, dict[trimmed]);
  else if (dict[bare]) node.nodeValue = orig.replace(bare, dict[bare]);
  else if (currentLang === 'pt') node.nodeValue = orig;
}
function applyLanguage() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach(translateNode);
  document.querySelectorAll('[title]').forEach(el => {
    if (!el.dataset.origTitle) el.dataset.origTitle = el.title;
    const dict = I18N[currentLang] || {};
    el.title = dict[el.dataset.origTitle] || el.dataset.origTitle;
  });
  document.querySelectorAll('[placeholder]').forEach(el => {
    if (!el.dataset.origPlaceholder) el.dataset.origPlaceholder = el.placeholder;
    const dict = I18N[currentLang] || {};
    el.placeholder = dict[el.dataset.origPlaceholder] || el.dataset.origPlaceholder;
  });
}
let langObserver = null;
function watchLanguage() {
  if (langObserver) langObserver.disconnect();
  langObserver = new MutationObserver(() => {
    langObserver.disconnect();
    applyLanguage();
    langObserver.observe(document.body, { childList: true, subtree: true });
  });
  langObserver.observe(document.body, { childList: true, subtree: true });
}
function showPicker(anchor, items, onPick) {
  hideCellMenu();
  const menu = document.createElement('div');
  menu.id = 'cellMenu';
  menu.className = 'cell-menu picker-menu';
  menu.innerHTML = items.map((it, i) =>
    `<button data-i="${i}">${it.active ? '● ' : ''}${esc(it.label)}</button>`).join('');
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.min(r.left, innerWidth - 300) + 'px';
  menu.style.top = (r.bottom + 6) + 'px';
  applyLanguage();
  menu.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    hideCellMenu();
    onPick(items[Number(b.dataset.i)].value);
  }));
}
$('#btnLang').addEventListener('click', e => { e.stopPropagation();
  showPicker(e.currentTarget, [
    { label: 'Português', value: 'pt', active: currentLang === 'pt' },
    { label: 'English', value: 'en', active: currentLang === 'en' },
    { label: 'Español', value: 'es', active: currentLang === 'es' },
    { label: '日本語', value: 'ja', active: currentLang === 'ja' },
    { label: 'Français', value: 'fr', active: currentLang === 'fr' },
    { label: 'Deutsch', value: 'de', active: currentLang === 'de' },
    { label: 'Italiano', value: 'it', active: currentLang === 'it' },
    { label: '한국어', value: 'ko', active: currentLang === 'ko' },
    { label: '中文', value: 'zh', active: currentLang === 'zh' },
    { label: 'Русский', value: 'ru', active: currentLang === 'ru' },
  ], lang => {
    currentLang = lang;
    localStorage.setItem('mugenmod-lang', lang);
    render();
    applyLanguage();
  });
});
// 'dark' was the old blue theme, now called Tema padrão; the new Tema
// escuro (dark gray/black) is stored as 'dark-gray'.
let currentTheme = localStorage.getItem('mugenmod-theme') || 'default';
if (currentTheme === 'dark') currentTheme = 'default';
function applyTheme() {
  document.body.classList.toggle('light', currentTheme === 'light');
  document.body.classList.toggle('dark-gray', currentTheme === 'dark-gray');
  localStorage.setItem('mugenmod-theme', currentTheme);
}
$('#btnTheme').addEventListener('click', e => { e.stopPropagation();
  showPicker(e.currentTarget, [
    { label: 'Tema padrão', value: 'default', active: currentTheme === 'default' },
    { label: 'Tema escuro', value: 'dark-gray', active: currentTheme === 'dark-gray' },
    { label: 'Tema claro', value: 'light', active: currentTheme === 'light' },
  ], theme => { currentTheme = theme; applyTheme(); });
});
applyTheme();
applyLanguage();
watchLanguage();

// Lista de chars/stages redimensionável arrastando a divisória.
(() => {
  const saved = Number(localStorage.getItem('mugenmod-list-width'));
  if (saved >= 180 && saved <= 640) document.documentElement.style.setProperty('--list-width', saved + 'px');
  const resizer = $('#listResizer');
  let raf = 0;
  resizer.addEventListener('pointerdown', e => {
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add('dragging');
    const move = ev => {
      const max = Math.max(180, Math.min(640, innerWidth - 420));
      const w = Math.max(180, Math.min(max, ev.clientX));
      document.documentElement.style.setProperty('--list-width', w + 'px');
      localStorage.setItem('mugenmod-list-width', String(Math.round(w)));
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { if (view === 'grid') renderGrid(); else if (view === 'stages') renderStages(); });
    };
    const up = () => {
      resizer.classList.remove('dragging');
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('pointerup', up);
      render();
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', up);
  });
})();

let resizeTimer = null;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => render(), 120);
});

document.querySelectorAll('.home-link').forEach(b =>
  b.addEventListener('click', () => {
    const sub = document.getElementById(b.dataset.target);
    const open = sub && !sub.hidden;
    document.querySelectorAll('.home-sub').forEach(x => { x.hidden = true; });
    if (sub) sub.hidden = open;
  }));
document.querySelectorAll('.home-sub-link, .home-donate').forEach(b =>
  b.addEventListener('click', () => window.api && api.openExternal(b.dataset.url)));
