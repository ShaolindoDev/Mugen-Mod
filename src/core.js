'use strict';
// Pure parsing/serialization for MUGEN & Ikemen GO select.def / system.def.
// Preserves everything outside the character/stage entry lines on save.

function splitLines(text) {
  return String(text || '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
}
function stripComment(line) {
  // MUGEN comments start with ; (outside quotes)
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inQ = !inQ;
    else if (line[i] === ';' && !inQ) return line.slice(0, i);
  }
  return line;
}
function commentOf(line) {
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inQ = !inQ;
    else if (line[i] === ';' && !inQ) return line.slice(i + 1).trim();
  }
  return '';
}
function splitCsv(s) {
  const out = []; let cur = '', inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { inQ = !inQ; cur += c; }
    else if (c === ',' && !inQ) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  if (cur.trim() !== '' || s.trim().endsWith(',')) out.push(cur.trim());
  return out;
}
const unquote = s => String(s || '').trim().replace(/^"(.*)"$/, '$1').trim();
const normKey = s => unquote(s).replace(/\\/g, '/').toLowerCase();

const LOCK_MARK = 'vselect-locked';

function parseCharLine(raw) {
  const comment = commentOf(raw);
  const body = stripComment(raw).trim();
  const locked = comment.toLowerCase().includes(LOCK_MARK);
  if (!body) return { type: 'empty', locked, comment: locked ? '' : comment };
  // Ikemen 'unlock' is Lua code and must be last; it may contain commas.
  let unlock = null, bodyNoUnlock = body;
  const unlockMatch = body.match(/(?:^|,)\s*unlock\s*=\s*(.*)$/i);
  if (unlockMatch) { unlock = unlockMatch[1].trim(); bodyNoUnlock = body.slice(0, unlockMatch.index).replace(/,\s*$/, ''); }
  const parts = splitCsv(bodyNoUnlock);
  const first = unquote(parts[0]);
  // Some screenpacks (Jump Force V14) write literal 'empty' for empty cells.
  if (/^empty$/i.test(first))
    return { type: 'empty', rawEmpty: true, locked, comment: locked ? '' : comment };
  if (/^randomselect$/i.test(first)) {
    const cell = { type: 'random', locked, comment: locked ? '' : comment, params: {} };
    for (const p of parts.slice(1)) {
      const m = p.match(/^([^=]+)=(.*)$/);
      if (m) cell.params[m[1].trim().toLowerCase()] = unquote(m[2]);
    }
    return cell;
  }
  const cell = {
    type: 'char', entry: first.replace(/\\/g, '/'), stages: [], music: '',
    order: null, includestage: null, exclude: null, boss: null, hidden: null, unlock, zoom: null,
    next: null, previous: null, select: null,
    extraParams: [], locked, comment: locked ? '' : comment,
  };
  for (const p of parts.slice(1)) {
    if (!p) continue;
    const m = p.match(/^([A-Za-z_][\w.]*|\d+)\s*=\s*(.*)$/);
    if (m) {
      const k = m[1].toLowerCase(), v = unquote(m[2]);
      if (k === 'music') cell.music = v;
      else if (k === 'order') cell.order = parseInt(v, 10);
      else if (k === 'includestage') cell.includestage = parseInt(v, 10);
      else if (k === 'exclude') cell.exclude = parseInt(v, 10);
      else if (k === 'boss') cell.boss = parseInt(v, 10);
      else if (k === 'hidden') cell.hidden = parseInt(v, 10);
      else if (k === 'next') cell.next = v;
      else if (k === 'previous') cell.previous = v;
      else if (k === 'select') cell.select = v;
      else if (k === 'zoom') cell.zoom = v;
      else cell.extraParams.push(`${m[1].trim()}=${v}`); // Ikemen match overrides etc.
    } else {
      cell.stages.push(unquote(p).replace(/\\/g, '/'));
    }
  }
  if (Number.isNaN(cell.order)) cell.order = null;
  return cell;
}

function serializeCharLine(cell) {
  const lock = cell.locked ? ` ; ${LOCK_MARK}` : (cell.comment ? ` ; ${cell.comment}` : '');
  if (!cell || cell.type === 'empty' || cell.type === 'none') return (cell && cell.rawEmpty ? 'empty' : '') + lock;
  if (cell.type === 'slot') {
    if (cell.chars && cell.chars.length)
      return ['slot = {', ...cell.chars.map(c => '  ' + serializeCharLine(c)), '}'].join('\r\n');
    return (cell.lines || []).join('\r\n');
  }
  if (cell.type === 'random') {
    const ps = Object.entries(cell.params || {}).map(([k, v]) => `${k}=${v}`);
    return ['randomselect', ...ps].join(', ') + lock;
  }
  const parts = [cell.entry];
  for (const s of cell.stages || []) if (s) parts.push(s);
  if (cell.music) parts.push(`music=${cell.music}`);
  if (cell.includestage !== null && cell.includestage !== undefined && cell.includestage !== '')
    parts.push(`includestage=${cell.includestage}`);
  if (cell.exclude) parts.push(`exclude=${cell.exclude}`);
  if (cell.boss) parts.push(`boss=${cell.boss}`);
  if (cell.hidden) parts.push(`hidden=${cell.hidden}`);
  if (cell.previous) parts.push(`previous=${cell.previous}`);
  if (cell.next) parts.push(`next=${cell.next}`);
  if (cell.select) parts.push(`select=${cell.select}`);
  if (cell.zoom !== null && cell.zoom !== undefined && cell.zoom !== '') parts.push(`zoom=${cell.zoom}`);
  if (cell.order !== null && cell.order !== undefined && cell.order !== '' && Number(cell.order) !== 1)
    parts.push(`order=${cell.order}`);
  for (const p of cell.extraParams || []) parts.push(p);
  if (cell.unlock) parts.push(`unlock=${cell.unlock}`);
  return parts.join(', ') + lock;
}

// Parse select.def keeping a template so untouched sections/comments survive.
function parseSelect(text) {
  const lines = splitLines(text);
  const cells = [], extraStages = [], options = {};
  let section = '', sawChars = false, sawStages = false;
  // Template entries: {kind:'line',text} | {kind:'chars'} | {kind:'stages'}
  const template = [];
  let charsPlaced = false, stagesPlaced = false;
  // Ikemen's stock select.def has blank lines inside the documentation block
  // before ";Insert your characters below." — those are not empty cells.
  const hasInsertMarker = lines.some(l => /insert your characters below/i.test(l));
  let pastInsertMarker = !hasInsertMarker;
  let slotLines = null;
  for (const raw of lines) {
    if (/insert your characters below/i.test(raw)) pastInsertMarker = true;
    if (slotLines) {
      slotLines.push(raw);
      if (stripComment(raw).trim() === '}') {
        const inner = slotLines.slice(1, -1).filter(l => stripComment(l).trim());
        const chars = inner.map(l => parseCharLine(l)).filter(c => c.type === 'char');
        cells.push({ type: 'slot', entry: chars.length ? chars[0].entry : '', chars,
          lines: slotLines, locked: false, comment: '' });
        slotLines = null;
      }
      continue;
    }
    const body = stripComment(raw).trim();
    const sec = body.match(/^\[([^\]]+)\]/);
    if (sec) {
      section = sec[1].trim().toLowerCase();
      if (section === 'characters') sawChars = true;
      if (section === 'extrastages') sawStages = true;
      template.push({ kind: 'line', text: raw });
      continue;
    }
    if (section === 'characters') {
      // Comment-only lines are documentation: keep them, they are not cells.
      // Blank lines ARE empty cells in MUGEN/Ikemen.
      if (body === '' && raw.trim().startsWith(';') && !raw.toLowerCase().includes(LOCK_MARK)) {
        template.push({ kind: 'line', text: raw }); continue;
      }
      if (body === '' && !pastInsertMarker) { template.push({ kind: 'line', text: raw }); continue; }
      if (!charsPlaced) { template.push({ kind: 'chars' }); charsPlaced = true; }
      if (/^slot\s*=\s*\{$/i.test(body)) { slotLines = [raw]; continue; }
      cells.push(parseCharLine(raw));
      continue;
    }
    if (section === 'extrastages') {
      if (!body) { template.push({ kind: 'line', text: raw }); continue; }
      if (!stagesPlaced) { template.push({ kind: 'stages' }); stagesPlaced = true; }
      extraStages.push(unquote(splitCsv(body)[0]).replace(/\\/g, '/'));
      continue;
    }
    if (section === 'options') {
      const m = body.match(/^([^=]+)=(.*)$/);
      if (m) options[m[1].trim().toLowerCase()] = unquote(m[2]);
    }
    template.push({ kind: 'line', text: raw });
  }
  // Trailing empty cells carry no meaning; keep internal ones (positioning).
  while (cells.length && cells[cells.length - 1].type === 'empty' && !cells[cells.length - 1].locked && !cells[cells.length - 1].rawEmpty) cells.pop();
  return { cells, extraStages, options, template, sawChars, sawStages,
    newline: /\r\n/.test(String(text || '')) ? '\r\n' : '\n' };
}

function serializeSelect(parsed, cells, extraStages) {
  const out = [];
  let charsDone = false, stagesDone = false;
  const charLines = () => {
    const cs = cells.slice();
    while (cs.length && cs[cs.length - 1].type === 'empty' && !cs[cs.length - 1].locked) cs.pop();
    return cs.map(serializeCharLine);
  };
  for (const t of parsed.template) {
    if (t.kind === 'chars') { out.push(...charLines()); charsDone = true; }
    else if (t.kind === 'stages') { out.push(...extraStages); stagesDone = true; }
    else out.push(t.text);
  }
  if (!charsDone) {
    // No [Characters] entries existed: insert after the header, or append section.
    const idx = out.findIndex(l => /^\s*\[characters\]/i.test(l));
    if (idx >= 0) out.splice(idx + 1, 0, ...charLines());
    else out.push('', '[Characters]', ...charLines());
  }
  if (!stagesDone && extraStages.length) {
    const idx = out.findIndex(l => /^\s*\[extrastages\]/i.test(l));
    if (idx >= 0) out.splice(idx + 1, 0, ...extraStages);
    else out.push('', '[ExtraStages]', ...extraStages);
  }
  const nl = parsed.newline || '\r\n';
  return out.join(nl).replace(/(\r\n|\n)+$/, nl);
}

// Generic INI-ish reader for char/stage/system defs.
function parseDef(text) {
  const sections = {}; let cur = '';
  for (const raw of splitLines(text)) {
    const body = stripComment(raw).trim();
    if (!body) continue;
    const sec = body.match(/^\[([^\]]+)\]/);
    if (sec) { cur = sec[1].trim().toLowerCase(); sections[cur] = sections[cur] || {}; continue; }
    const m = body.match(/^([^=]+)=(.*)$/);
    if (m && cur) sections[cur][m[1].trim().toLowerCase()] = unquote(m[2]);
  }
  return sections;
}

// Ordered sections (backgrounds/actions may repeat names and order matters).
function parseOrderedSections(text) {
  const out = []; let cur = null;
  for (const raw of splitLines(text)) {
    const body = stripComment(raw).trim();
    if (!body) continue;
    const sec = body.match(/^\[([^\]]+)\]/);
    if (sec) { cur = { name: sec[1].trim().toLowerCase(), kv: {}, lines: [] }; out.push(cur); continue; }
    if (!cur) continue;
    cur.lines.push(body);
    const m = body.match(/^([^=]+)=(.*)$/);
    if (m) cur.kv[m[1].trim().toLowerCase()] = unquote(m[2]);
  }
  return out;
}
function firstActionFrames(text) {
  const actions = {};
  for (const sec of parseOrderedSections(text)) {
    const m = sec.name.match(/^begin action\s+(-?\d+)$/);
    if (!m) continue;
    // Steady state: if the animation loops, the frame after Loopstart is
    // what stays on screen (intro overlays before it are transient).
    let seenLoop = false, first = null;
    for (const body of sec.lines) {
      if (/^loopstart$/i.test(body)) { seenLoop = true; continue; }
      if (/^clsn/i.test(body) || body.includes('=')) continue;
      const p = body.split(',').map(x => x.trim());
      const g = parseInt(p[0], 10), idx = parseInt(p[1], 10);
      if (Number.isFinite(g) && Number.isFinite(idx)) {
        const frame = { spriteno: [g, idx], x: parseFloat(p[2]) || 0, y: parseFloat(p[3]) || 0,
          flip: (p[5] || '').toUpperCase(), scale: [parseFloat(p[7]) || 1, parseFloat(p[8]) || 1] };
        if (!first) first = frame;
        if (seenLoop) { actions[m[1]] = frame; first = null; break; }
      }
    }
    if (first) actions[m[1]] = first;
  }
  return actions;
}
function bgElements(text, prefix) {
  const actions = firstActionFrames(text);
  const allActions = {};
  for (const a of parseAir(text)) allActions[String(a.action)] = a;
  const num = (v, d) => { const n = parseFloat(String(v || '').split(',')[0]); return Number.isFinite(n) ? n : d; };
  const pair = (v, d) => {
    const p = String(v || '').split(',').map(x => parseFloat(x));
    const a = Number.isFinite(p[0]) ? p[0] : d[0];
    return [a, Number.isFinite(p[1]) ? p[1] : (String(v || '').includes(',') ? d[1] : a)];
  };
  const sprNo = v => {
    const p = String(v || '').split(',').map(x => parseInt(x, 10));
    return Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
  };
  const quad = v => {
    const p = String(v || '').split(',').map(x => parseFloat(x));
    return p.length >= 4 && p.every(Number.isFinite) ? p : null;
  };
  const bg = [];
  for (const sec of parseOrderedSections(text)) {
    if (sec.name !== prefix && !sec.name.startsWith(prefix + ' ')) continue;
    const kv = sec.kv;
    let frame = null, spr = sprNo(kv.spriteno);
    const actionNo = kv.actionno !== undefined ? Math.round(num(kv.actionno, -1)) : null;
    if (!spr && actionNo !== null) { frame = actions[String(actionNo)] || null; spr = frame && frame.spriteno; }
    if (!spr || spr[0] < 0) continue;
    bg.push({
      name: sec.name, type: (kv.type || 'normal').toLowerCase(), spriteno: spr, actionno: actionNo,
      frameOffset: frame ? [frame.x, frame.y] : [0, 0], frameFlip: frame ? frame.flip : '',
      frameScale: frame ? frame.scale : [1, 1],
      animFrames: actionNo !== null && allActions[String(actionNo)]
        ? allActions[String(actionNo)].frames.map(f => ({
            spriteno: [f.group, f.index], time: f.time, x: f.x, y: f.y, flip: f.flip }))
        : null,
      start: pair(kv.start, [0, 0]), delta: pair(kv.delta, [1, 1]),
      layerno: Math.round(num(kv.layerno, 0)), id: Math.round(num(kv.id, 0)),
      tile: pair(kv.tile, [0, 0]), tilespacing: pair(kv.tilespacing, [0, 0]),
      trans: (kv.trans || '').toLowerCase(), alpha: pair(kv.alpha, [256, 0]),
      mask: num(kv.mask, 0) !== 0, scale: pair(kv.scale, [1, 1]), window: quad(kv.window),
      xscale: pair(kv.xscale, [1, 1]), yscalestart: num(kv.yscalestart, 100), width: num(kv.width, 0),
    });
  }
  return bg;
}

function parseSystem(text) {
  const def = parseDef(text);
  const si = def['select info'] || {};
  const info = def['info'] || {};
  const num = (v, d) => { const n = parseFloat(String(v || '').split(',')[0]); return Number.isFinite(n) ? n : d; };
  const pair = (v, d) => {
    const p = String(v || '').split(',').map(x => parseFloat(x));
    const a = Number.isFinite(p[0]) ? p[0] : d[0];
    return [a, Number.isFinite(p[1]) ? p[1] : (String(v || '').includes(',') ? d[1] : a)];
  };
  const sprNo = v => {
    const p = String(v || '').split(',').map(x => parseInt(x, 10));
    return Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
  };
  const quad = v => {
    const p = String(v || '').split(',').map(x => parseFloat(x));
    return p.length >= 4 && p.every(Number.isFinite) ? p : null;
  };
  const bg = bgElements(text, 'selectbg');
  const face = p => ({
    spr: sprNo(si[`${p}.face.spr`]) || [9000, 1],
    anim: si[`${p}.face.anim`] !== undefined ? Math.round(num(si[`${p}.face.anim`], 0)) : null,
    offset: pair(si[`${p}.face.offset`], [0, 0]),
    scale: pair(si[`${p}.face.scale`], [1, 1]),
    facing: num(si[`${p}.face.facing`], p === 'p2' ? -1 : 1),
    window: quad(si[`${p}.face.window`]), layerno: Math.round(num(si[`${p}.face.layerno`], 0)),
  });
  const cursor = p => ({
    startcell: pair(si[`${p}.cursor.startcell`], [0, 0]),
    activeSpr: sprNo(si[`${p}.cursor.active.spr`]),
    activeAnim: si[`${p}.cursor.active.anim`] !== undefined ? Math.round(num(si[`${p}.cursor.active.anim`], 0)) : null,
    activeScale: pair(si[`${p}.cursor.active.scale`], [1, 1]),
    doneSpr: sprNo(si[`${p}.cursor.done.spr`]),
    doneScale: pair(si[`${p}.cursor.done.scale`], [1, 1]),
  });
  const fontSpec = v => {
    const p = String(v || '').split(',').map(x => parseFloat(x));
    return Number.isFinite(p[0]) ? { font: p[0], bank: p[1] || 0, align: p[2] || 0,
      color: p.length >= 6 ? p.slice(3, 6) : null } : null;
  };
  return {
    name: info.name || '', localcoord: pair(info.localcoord, [320, 240]),
    rows: Math.max(1, Math.round(num(si.rows, 2))),
    columns: Math.max(1, Math.round(num(si.columns, 5))),
    cellSize: pair(si['cell.size'], [27, 27]),
    cellSpacing: pair(si['cell.spacing'], [2, 2]),
    pos: pair(si.pos, [0, 0]),
    portraitScale: pair(si['portrait.scale'], [1, 1]),
    portraitOffset: pair(si['portrait.offset'], [0, 0]),
    cellBgSpr: sprNo(si['cell.bg.spr']), cellBgScale: pair(si['cell.bg.scale'], [1, 1]),
    cellRandomSpr: sprNo(si['cell.random.spr']), cellRandomScale: pair(si['cell.random.scale'], [1, 1]),
    showEmptyBoxes: num(si.showemptyboxes, 1) !== 0,
    portraitSpr: sprNo(si['portrait.spr']) || [9000, 0],
    titleOffset: pair(si['title.offset'], [0, 0]), titleFont: fontSpec(si['title.font']),
    titleLayerno: Math.round(num(si['title.layerno'], 0)),
    p1Name: { offset: pair(si['p1.name.offset'], [0, 0]), font: fontSpec(si['p1.name.font']) },
    p2Name: { offset: pair(si['p2.name.offset'], [0, 0]), font: fontSpec(si['p2.name.font']) },
    p1Cursor: cursor('p1'), p2Cursor: cursor('p2'),
    bgClearColor: (() => { const p = String((def.selectbgdef || {}).bgclearcolor || '').split(',').map(Number);
      return p.length >= 3 && p.every(Number.isFinite) ? p.slice(0, 3) : [0, 0, 0]; })(),
    fonts: Object.fromEntries(Object.entries(def.files || {}).filter(([k]) => /^font\d+$/.test(k))),
    titleText: si['title.arcade.text'] || 'ARCADE',
    p1Face: face('p1'), p2Face: face('p2'),
    sprFile: (def.files || {}).spr || '',
    bgSprFile: (def.selectbgdef || {}).spr || '',
    bg,
  };
}

// Stage def: name, localcoord, sprite file and [BG ...] elements for preview.
function parseStage(text) {
  const def = parseDef(text);
  const info = def.info || {}, si = def.stageinfo || {};
  const num = (v, d) => { const n = parseFloat(String(v || '').split(',')[0]); return Number.isFinite(n) ? n : d; };
  const pair = (v, d) => {
    const p = String(v || '').split(',').map(x => parseFloat(x));
    const a = Number.isFinite(p[0]) ? p[0] : d[0];
    return [a, Number.isFinite(p[1]) ? p[1] : (String(v || '').includes(',') ? d[1] : a)];
  };
  const sprNo = v => {
    const p = String(v || '').split(',').map(x => parseInt(x, 10));
    return Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
  };
  const bg = bgElements(text, 'bg');
  return {
    name: info.displayname || info.name || '', author: info.author || '',
    localcoord: pair(si.localcoord, [320, 240]),
    xscale: num(si.xscale, 1), yscale: num(si.yscale, 1), zoffset: num(si.zoffset, 0),
    cameraStart: [num((def.camera || {}).startx, 0), num((def.camera || {}).starty, 0)],
    bgClearColor: (() => { const p = String((def.bgdef || {}).bgclearcolor || '').split(',').map(Number);
      return p.length >= 3 && p.every(Number.isFinite) ? p.slice(0, 3) : [0, 0, 0]; })(),
    sprFile: (def.bgdef || {}).spr || '', bg,
  };
}

// Rewrite rows/columns inside [Select Info] only.
function serializeSystemGrid(text, rows, columns, cellSize, pos) {
  const lines = splitLines(text); let section = '', doneR = false, doneC = false, doneS = false;
  const out = lines.map(raw => {
    const body = stripComment(raw).trim();
    const sec = body.match(/^\[([^\]]+)\]/);
    if (sec) { section = sec[1].trim().toLowerCase(); return raw; }
    if (section === 'select info') {
      if (!doneR && /^rows\s*=/i.test(body)) { doneR = true; return `rows = ${rows}`; }
      if (!doneC && /^columns\s*=/i.test(body)) { doneC = true; return `columns = ${columns}`; }
      if (cellSize && !doneS && /^cell\.size\s*=/i.test(body)) { doneS = true; return `cell.size = ${cellSize[0]},${cellSize[1]}`; }
      if (pos && !doneP && /^pos\s*=/i.test(body)) { doneP = true; return `pos = ${pos[0]},${pos[1]}`; }
    }
    return raw;
  });
  if (!doneR || !doneC || (cellSize && !doneS)) {
    const idx = out.findIndex(l => /^\s*\[select info\]/i.test(l));
    const add = [];
    if (!doneR) add.push(`rows = ${rows}`);
    if (!doneC) add.push(`columns = ${columns}`);
    if (cellSize && !doneS) add.push(`cell.size = ${cellSize[0]},${cellSize[1]}`);
    if (pos && !doneP) add.push(`pos = ${pos[0]},${pos[1]}`);
    if (idx >= 0) out.splice(idx + 1, 0, ...add); else out.push('', '[Select Info]', ...add);
  }
  return out.join('\r\n');
}


// ---- MugenHook animated portraits ----
// .air parser: actions with frames (group, index, offset, time, flip).
function parseAir(text) {
  const actions = [];
  let cur = null;
  for (const raw of splitLines(String(text || '').replace(/^﻿/, ''))) {
    const body = stripComment(raw).trim();
    const sec = body.match(/^\[begin action\s+(-?\d+)\]/i);
    if (sec) { cur = { action: parseInt(sec[1], 10), frames: [], loopStart: 0 }; actions.push(cur); continue; }
    if (!cur || !body) continue;
    if (/^loopstart$/i.test(body)) { cur.loopStart = cur.frames.length; continue; }
    if (/^clsn/i.test(body) || body.includes('=')) continue;
    const p = body.split(',').map(x => x.trim());
    const g = parseInt(p[0], 10), idx = parseInt(p[1], 10);
    if (!Number.isFinite(g) || !Number.isFinite(idx)) continue;
    cur.frames.push({
      group: g, index: idx,
      x: parseFloat(p[2]) || 0, y: parseFloat(p[3]) || 0,
      time: Math.max(1, parseInt(p[4], 10) || 1),
      flip: (p[5] || '').toUpperCase(),
    });
  }
  return actions.filter(a => a.frames.length);
}

// cfg/animatedPortraits.dat entries. Mode 0: row col anim alt select altSelect air scaleX scaleY
// Mode 1: charId anim alt select altSelect air scaleX scaleY
function parseAnimatedPortraits(text, mode) {
  const entries = [];
  for (const raw of splitLines(text)) {
    const body = stripComment(raw).trim();
    if (!body) continue;
    const p = body.split(/\s+/);
    const nums = p.slice(0, mode === 1 ? 5 : 6).map(Number);
    if (nums.some(n => !Number.isFinite(n))) continue;
    const air = p[mode === 1 ? 5 : 6] || '';
    const scaleX = parseFloat(p[mode === 1 ? 6 : 7]);
    const scaleY = parseFloat(p[mode === 1 ? 7 : 8]);
    if (mode === 1) {
      entries.push({ charId: nums[0], anim: nums[1], altAnim: nums[2], selectAnim: nums[3],
        altSelectAnim: nums[4], air, scaleX: Number.isFinite(scaleX) ? scaleX : 1,
        scaleY: Number.isFinite(scaleY) ? scaleY : 1, raw });
    } else {
      entries.push({ row: nums[0], col: nums[1], anim: nums[2], altAnim: nums[3],
        selectAnim: nums[4], altSelectAnim: nums[5], air,
        scaleX: Number.isFinite(scaleX) ? scaleX : 1,
        scaleY: Number.isFinite(scaleY) ? scaleY : 1, raw });
    }
  }
  return entries;
}

function animatedPortraitLine(entry, mode) {
  const scale = `${Number(entry.scaleX ?? 1).toFixed(2)} ${Number(entry.scaleY ?? 1).toFixed(2)}`;
  return mode === 1
    ? `${entry.charId} ${entry.anim} ${entry.altAnim} ${entry.selectAnim} ${entry.altSelectAnim} ${entry.air} ${scale}`
    : `${entry.row} ${entry.col} ${entry.anim} ${entry.altAnim} ${entry.selectAnim} ${entry.altSelectAnim} ${entry.air} ${scale}`;
}

// Insert/replace one entry, preserving comments and other lines.
function upsertAnimatedPortrait(text, entry, mode) {
  const lines = splitLines(text || '');
  const key = e => mode === 1 ? e.charId === entry.charId : (e.row === entry.row && e.col === entry.col);
  let done = false;
  const out = lines.map(raw => {
    const body = stripComment(raw).trim();
    if (!body || done) return raw;
    const parsed = parseAnimatedPortraits(body, mode)[0];
    if (parsed && key(parsed)) { done = true; return animatedPortraitLine(entry, mode); }
    return raw;
  });
  if (!done) {
    if (out.length && out[out.length - 1] === '') out.splice(out.length - 1, 0, animatedPortraitLine(entry, mode));
    else out.push(animatedPortraitLine(entry, mode));
  }
  return out.join('\r\n').replace(/(\r\n)+$/, '\r\n');
}

// cfg/frameLoader.dat: "group index" lines; ensure required + used sprites.
function ensureFrameLoader(text, sprites) {
  const have = new Set();
  const lines = splitLines(text || '');
  for (const raw of lines) {
    const m = stripComment(raw).trim().match(/^(-?\d+)\s+(-?\d+)$/);
    if (m) have.add(`${m[1]} ${m[2]}`);
  }
  const add = [];
  for (const [g, i] of [[9000, 0], [9000, 1], [9000, 2], ...sprites]) {
    const k = `${g} ${i}`;
    if (!have.has(k)) { have.add(k); add.push(k); }
  }
  if (!add.length) return text;
  const out = lines.slice();
  if (out.length && out[out.length - 1] === '') out.splice(out.length - 1, 0, ...add);
  else out.push(...add);
  return out.join('\r\n').replace(/(\r\n)+$/, '\r\n');
}

// mugenhook.ini boolean/int flags, preserving the rest of the file.
function setIniFlag(text, key, value) {
  const lines = splitLines(text || '');
  let done = false;
  const out = lines.map(raw => {
    if (done) return raw;
    const m = raw.match(new RegExp(`^(\\s*;?\\s*)${key}\\s*=.*$`, 'i'));
    if (m) { done = true; return `${key} = ${value}`; }
    return raw;
  });
  if (!done) out.push(`${key} = ${value}`);
  return out.join('\r\n').replace(/(\r\n)+$/, '\r\n');
}
function getIniFlag(text, key) {
  for (const raw of splitLines(text || '')) {
    const m = raw.match(new RegExp(`^\\s*${key}\\s*=\\s*(\\S+)`, 'i'));
    if (m) return m[1];
  }
  return null;
}
module.exports = {
  splitLines, stripComment, splitCsv, unquote, normKey, LOCK_MARK,
  parseCharLine, serializeCharLine, parseSelect, serializeSelect,
  parseDef, parseOrderedSections, firstActionFrames, bgElements, parseSystem, parseStage, serializeSystemGrid,
  parseAir, parseAnimatedPortraits, animatedPortraitLine, upsertAnimatedPortrait,
  ensureFrameLoader, setIniFlag, getIniFlag, setSystemFace, setSystemFaceDisplay,
};

// Rewrite p1.face.offset / p1.face.scale inside [Select Info] (MugenHook
// animated portraits are drawn at the face position).
function setSystemFace(text, offset, scale) {
  const lines = splitLines(text || '');
  let section = '', doneOff = false, doneScale = false;
  const out = lines.map(raw => {
    const body = stripComment(raw).trim();
    const sec = body.match(/^\[([^\]]+)\]/);
    if (sec) { section = sec[1].trim().toLowerCase(); return raw; }
    if (section === 'select info') {
      if (!doneOff && /^p1\.face\.offset\s*=/i.test(body)) {
        doneOff = true; return `p1.face.offset = ${Math.round(offset[0])}, ${Math.round(offset[1])}`;
      }
      if (!doneScale && /^p1\.face\.scale\s*=/i.test(body)) {
        doneScale = true; return `p1.face.scale = ${Number(scale[0]).toFixed(3)}, ${Number(scale[1]).toFixed(3)}`;
      }
    }
    return raw;
  });
  if (!doneOff || !doneScale) {
    const idx = out.findIndex(l => /^\s*\[select info\]/i.test(l));
    const add = [];
    if (!doneOff) add.push(`p1.face.offset = ${Math.round(offset[0])}, ${Math.round(offset[1])}`);
    if (!doneScale) add.push(`p1.face.scale = ${Number(scale[0]).toFixed(3)}, ${Number(scale[1]).toFixed(3)}`);
    if (idx >= 0) out.splice(idx + 1, 0, ...add); else out.push('', '[Select Info]', ...add);
  }
  return out.join('\r\n').replace(/(\r\n)+$/, '\r\n');
}

// Ikemen big portrait: choose portrait sprite (p1/p2.face.spr) or character
// animation (p1/p2.face.anim) in [Select Info] of system.def.
function setSystemFaceDisplay(text, mode, anim) {
  const lines = splitLines(text || '');
  let section = '';
  const seen = {};
  const out = lines.map(raw => {
    const body = stripComment(raw).trim();
    const sec = body.match(/^\[([^\]]+)\]/);
    if (sec) { section = sec[1].trim().toLowerCase(); return raw; }
    if (section !== 'select info') return raw;
    const m = body.match(/^(p[12])\.face\.(anim|spr)\s*=/i);
    if (!m) return raw;
    const key = m[1].toLowerCase() + '.' + m[2].toLowerCase();
    if (seen[key]) return raw;
    seen[key] = true;
    if (mode === 'anim')
      return m[2].toLowerCase() === 'anim' ? `${m[1].toLowerCase()}.face.anim = ${Math.round(Number(anim) || 0)}` : ';' + raw.trimStart();
    return m[2].toLowerCase() === 'spr' ? `${m[1].toLowerCase()}.face.spr = 9000, 1` : ';' + raw.trimStart();
  });
  const add = [];
  for (const p of ['p1', 'p2']) {
    if (mode === 'anim' && !seen[p + '.anim']) add.push(`${p}.face.anim = ${Math.round(Number(anim) || 0)}`);
    if (mode !== 'anim' && !seen[p + '.spr']) add.push(`${p}.face.spr = 9000, 1`);
  }
  if (add.length) {
    const idx = out.findIndex(l => /^\s*\[select info\]/i.test(l));
    if (idx >= 0) out.splice(idx + 1, 0, ...add); else out.push('', '[Select Info]', ...add);
  }
  return out.join('\r\n').replace(/(\r\n)+$/, '\r\n');
}
