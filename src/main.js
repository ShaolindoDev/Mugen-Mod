'use strict';
const { app, BrowserWindow, dialog, ipcMain, shell, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const core = require('./core');
const { extractPortraitInfo, extractSprite, replacePortraits } = require('./sff');

let win = null;
const VERSION = require('../package.json').version;

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    x: area.x, y: area.y, width: area.width, height: area.height,
    minWidth: 800, minHeight: 500, show: false, fullscreenable: true, maximizable: true,
    backgroundColor: '#10131c', title: 'Mugen Mod',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.setMenuBarVisibility(false);
  // Open filling the monitor; F11 toggles true fullscreen.
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  const fitDisplay = () => {
    const display = screen.getDisplayMatching(win.getBounds());
    if (win.isFullScreen()) win.setBounds(display.bounds);
    else if (win.isMaximized()) win.setBounds(display.workArea);
  };
  win.on('maximize', fitDisplay);
  win.on('enter-full-screen', fitDisplay);
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  if (process.env.SHAOSELECT_RECORD) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise(r => setTimeout(r, 1500));
      try { await win.webContents.executeJavaScript(fs.readFileSync(path.join(__dirname, 'record-demo.js'), 'utf8')); }
      catch (e) { console.error('record demo:', e); }
      await new Promise(r => setTimeout(r, 800));
      app.quit();
    });
  }
  if (process.env.SHAOSELECT_DRAG_SHOT || process.env.SHAOSELECT_DRAG_RECORD) {
    win.webContents.once('did-finish-load', async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      let pts = null;
      for (let n = 0; n < 120 && !pts; n++) {
        pts = await win.webContents.executeJavaScript(`(() => {
          if (!document.querySelector('#libCount')?.textContent.includes('4 de 4')) return null;
          const item = document.querySelector('.lib-item[data-entry="kfm"]');
          const cell = document.querySelector('#grid .cell[data-i="0"]');
          if (!item || !cell) return null;
          const a = item.getBoundingClientRect(), b = cell.getBoundingClientRect();
          return { x1: a.left + 30, y1: a.top + a.height / 2, x2: b.left + b.width / 2, y2: b.top + b.height / 2 };
        })()`).catch(() => null);
        if (!pts) await sleep(500);
      }
      if (!pts) { app.quit(); return; }
      await win.webContents.executeJavaScript(`(() => {
        const c = document.createElement('div'); c.id = 'dragCaption';
        c.textContent = 'Arrastando só o quadradinho com a foto';
        c.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);z-index:9999;background:#000d;color:#fff;font:700 24px "Segoe UI",sans-serif;padding:12px 26px;border-radius:14px;border:2px solid #ffcf3f;pointer-events:none;white-space:nowrap';
        document.body.appendChild(c);
      })()`);
      await sleep(1800);
      try { win.webContents.debugger.attach('1.3'); } catch {}
      const send = (type, x, y) => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: type === 'mouseMove' ? 'mouseMoved' : type === 'mouseDown' ? 'mousePressed' : 'mouseReleased',
        x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1,
        buttons: type === 'mouseUp' ? 0 : 1,
      }).catch(() => {});
      send('mouseMove', pts.x1, pts.y1); await sleep(300);
      send('mouseDown', pts.x1, pts.y1); await sleep(300);
      const midX = (pts.x1 + pts.x2) / 2, midY = (pts.y1 + pts.y2) / 2 + 120;
      for (let i = 1; i <= 24; i++) {
        send('mouseMove', pts.x1 + (midX - pts.x1) * i / 24, pts.y1 + (midY - pts.y1) * i / 24);
        await sleep(70);
      }
      await sleep(900);
      if (process.env.SHAOSELECT_DRAG_SHOT) {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.SHAOSELECT_DRAG_SHOT, img.toPNG());
      }
      for (let i = 1; i <= 24; i++) {
        send('mouseMove', midX + (pts.x2 - midX) * i / 24, midY + (pts.y2 - midY) * i / 24);
        await sleep(70);
      }
      await sleep(500);
      send('mouseUp', pts.x2, pts.y2);
      await sleep(1800);
      app.quit();
    });
  }
  if (process.env.SHAOSELECT_SHOT) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise(r => setTimeout(r, Number(process.env.SHAOSELECT_SHOT_DELAY) || 900));
      const img = await win.webContents.capturePage();
      fs.writeFileSync(process.env.SHAOSELECT_SHOT, img.toPNG());
      app.quit();
    });
  }
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

// ---------- filesystem helpers ----------
const exists = p => { try { return fs.existsSync(p); } catch { return false; } };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
function readText(p) {
  const buf = fs.readFileSync(p);
  // MUGEN defs are often ANSI/Shift-JIS; latin1 keeps bytes round-trippable enough for names.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return buf.toString('latin1'); }
}
function listDir(p) { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } }
function findCaseInsensitive(dir, name) {
  const hit = listDir(dir).find(e => e.name.toLowerCase() === name.toLowerCase());
  return hit ? path.join(dir, hit.name) : null;
}
const rel = (from, to) => path.relative(from, to).split(path.sep).join('/');

function locateGame(input) {
  let root = input, selectPath = null;
  if (/select\.def$/i.test(input) && !isDir(input)) {
    selectPath = input;
    const parent = path.dirname(input);
    root = path.basename(parent).toLowerCase() === 'data' ? path.dirname(parent)
      : (path.basename(path.dirname(parent)).toLowerCase() === 'data' ? path.dirname(path.dirname(parent)) : parent);
  } else {
    // Igual o VSelect: abre pelo executável do MUGEN/Ikemen; a pasta do
    // jogo é a pasta onde o executável está. Pasta também continua aceita.
    root = isDir(input) ? input : path.dirname(input);
    selectPath = findCaseInsensitive(path.join(root, 'data'), 'select.def') ||
                 findCaseInsensitive(root, 'select.def');
    if (!selectPath) {
      // Motif subfolder: data/<motif>/select.def
      for (const e of listDir(path.join(root, 'data'))) {
        if (e.isDirectory()) {
          const c = findCaseInsensitive(path.join(root, 'data', e.name), 'select.def');
          if (c) { selectPath = c; break; }
        }
      }
    }
  }
  if (!selectPath) throw new Error('Não achei o select.def. Escolha o executável do MUGEN/Ikemen (ex.: Mugen.exe).');
  const motifDir = path.dirname(selectPath);
  let systemPath = null;
  // MUGEN points at its motif in data/mugen.cfg: motif = data/mugen1/system.def
  const cfgPath = findCaseInsensitive(path.join(root, 'data'), 'mugen.cfg');
  if (cfgPath) {
    const m = readText(cfgPath).match(/^\s*motif\s*=\s*([^;\r\n]+)/im);
    if (m) {
      const relPath = m[1].trim().replace(/\\/g, '/');
      for (const base of [root, path.join(root, 'data')]) {
        const cand = path.join(base, relPath);
        if (exists(cand)) { systemPath = cand; break; }
        const ci = findCaseInsensitive(path.dirname(cand), path.basename(cand));
        if (ci) { systemPath = ci; break; }
      }
    }
  }
  if (!systemPath) systemPath = findCaseInsensitive(motifDir, 'system.def');
  if (!systemPath) systemPath = findCaseInsensitive(path.join(root, 'data'), 'system.def');
  if (!systemPath) {
    // Ikemen GO keeps the motif in data/<motif>/system.def (default: ikemen1).
    const dataDir = path.join(root, 'data');
    const motifs = listDir(dataDir).filter(e => e.isDirectory())
      .sort((a, b) => (b.name.toLowerCase() === 'ikemen1') - (a.name.toLowerCase() === 'ikemen1'));
    for (const m of motifs) {
      const c = findCaseInsensitive(path.join(dataDir, m.name), 'system.def');
      if (c) { systemPath = c; break; }
    }
  }
  const engine = (exists(path.join(root, 'Ikemen_GO.exe')) || exists(path.join(root, 'Ikemen_GO')) ||
    exists(path.join(root, 'Ikemen_GO_Linux')) || exists(path.join(root, 'save', 'config.json')) ||
    exists(path.join(root, 'data', 'ikemen1')))
    ? 'Ikemen GO' : 'MUGEN';
  return { root, selectPath, systemPath, engine };
}

// Resolve um caminho relativo sem diferenciar maiúsculas/minúsculas.
function resolveCI(base, relPath) {
  let cur = base;
  for (const seg of relPath.split('/').filter(x => x && x !== '.')) {
    if (seg === '..') { cur = path.dirname(cur); continue; }
    const cand = path.join(cur, seg);
    if (exists(cand)) { cur = cand; continue; }
    const ci = findCaseInsensitive(cur, seg);
    if (!ci) return null;
    cur = ci;
  }
  return cur;
}

// Carrega SÓ os chars escritos no select.def, pelo nome ou caminho
// especificado lá (igual o VSelect). Nada de varrer a pasta chars/
// inteira: num MUGEN pesado são milhares de chars fora da tela.
function loadCharsFromSelect(root, entries) {
  const charsDir = findCaseInsensitive(root, 'chars') || path.join(root, 'chars');
  const seen = new Set();
  const out = [];
  for (const rawEntry of entries) {
    const entry = String(rawEntry).replace(/\\/g, '/');
    const key = core.normKey(entry);
    if (!entry || seen.has(key) || key === 'randomselect') continue;
    seen.add(key);
    const base = path.basename(entry).replace(/\.def$/i, '');
    let defPath = null;
    const candidates = [];
    if (path.isAbsolute(entry)) candidates.push(entry);
    if (/\.def$/i.test(entry)) candidates.push(resolveCI(charsDir, entry), resolveCI(root, entry));
    else {
      candidates.push(resolveCI(charsDir, `${entry}/${base}.def`));
      candidates.push(resolveCI(charsDir, `${entry}.def`));
      const folder = resolveCI(charsDir, entry);
      if (folder && isDir(folder)) {
        const defs = listDir(folder).filter(f => /\.def$/i.test(f.name));
        const pick = defs.find(f => f.name.toLowerCase() === `${base.toLowerCase()}.def`) || defs[0];
        if (pick) candidates.push(path.join(folder, pick.name));
      }
    }
    defPath = candidates.find(c => c && exists(c) && !isDir(c)) || null;
    if (!defPath) {
      out.push({ entry, name: base, localcoord: '', author: '', defPath: null,
        folder: resolveCI(charsDir, entry) || path.join(charsDir, entry),
        portrait: null, portraitW: 0, portraitH: 0, portraitAxisX: 0, portraitAxisY: 0,
        bigPortrait: null, bigW: 0, bigH: 0, bigAxisX: 0, bigAxisY: 0,
        airPath: null, sffPath: null, _sffForPortrait: null, airRel: '' });
      continue;
    }
    let text = ''; try { text = readText(defPath); } catch {}
    const def = core.parseDef(text);
    const info = def.info || {}, files = def.files || {};
    const folder = path.dirname(defPath);
    const resolveFile = relFile => {
      if (!relFile) return null;
      const c = resolveCI(folder, String(relFile).replace(/\\/g, '/'));
      return c && exists(c) ? c : null;
    };
    let sffPath = resolveFile(files.sprite);
    let sffForPortrait = sffPath;
    if (!sffForPortrait) {
      const anySff = listDir(folder).find(f => /\.sff$/i.test(f.name) && !/(intro|ending|story)/i.test(f.name));
      if (anySff) sffForPortrait = path.join(folder, anySff.name);
    }
    const airPath = resolveFile(files.anim);
    out.push({ entry, name: info.displayname || info.name || base,
      localcoord: info.localcoord || '', author: info.author || '',
      defPath, folder,
      portrait: null, portraitW: 0, portraitH: 0, portraitAxisX: 0, portraitAxisY: 0,
      bigPortrait: null, bigW: 0, bigH: 0, bigAxisX: 0, bigAxisY: 0,
      airPath, sffPath, _sffForPortrait: sffForPortrait,
      airRel: airPath ? rel(root, airPath).replace(/\//g, '\\') : '' });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function scanChars(root, preferredEntries = []) {
  const charsDir = findCaseInsensitive(root, 'chars') || path.join(root, 'chars');
  const out = [];
  const dirCache = new Map();
  const listCached = dir => { if (!dirCache.has(dir)) dirCache.set(dir, listDir(dir)); return dirCache.get(dir); };
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let foundCharHere = false;
    // Arquivos primeiro: se esta pasta já é um char, não descer nas
    // subpastas dele (MUGEN pesado tem milhares de arquivos lá dentro).
    const entries = listDir(dir).sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!foundCharHere || depth === 0) walk(full, depth + 1); }
      else if (/\.def$/i.test(e.name)) {
        let text; try { text = readText(full); } catch { continue; }
        const def = core.parseDef(text);
        const info = def.info || {}, files = def.files || {};
        // Every char in chars/ shows in the list, in the select screen or not.
        const looksChar = files.sprite || files.cmd || files.cns || files.st || files.anim ||
          listCached(path.dirname(full)).some(f => /\.(sff|air|cmd)$/i.test(f.name));
        if (!looksChar || (!info.name && !info.displayname && !files.sprite)) continue;
        foundCharHere = true;
        const folderRel = rel(charsDir, path.dirname(full));
        const base = path.basename(full, '.def');
        const folderName = path.basename(path.dirname(full));
        const entry = folderRel === '.' ? base
          : (base.toLowerCase() === folderName.toLowerCase() ? folderRel : `${folderRel}/${base}.def`);
        let portrait = null, portraitW = 0, portraitH = 0, portraitAxisX = 0, portraitAxisY = 0, bigPortrait = null, bigW = 0, bigH = 0, bigAxisX = 0, bigAxisY = 0, sffForPortrait = null;
        if (files.sprite) {
          let sff = path.join(path.dirname(full), files.sprite.replace(/\\/g, '/'));
          if (!exists(sff)) sff = findCaseInsensitive(path.dirname(sff), path.basename(sff)) || sff;
          if (exists(sff)) sffForPortrait = sff;
        }
        if (!sffForPortrait) {
          // Declared sprite missing: use any .sff in the char folder.
          const anySff = listCached(path.dirname(full)).find(f => /\.sff$/i.test(f.name) &&
            !/(intro|ending|story)/i.test(f.name));
          if (anySff) sffForPortrait = path.join(path.dirname(full), anySff.name);
        }
        let airPath = null, sffPath = null;
        if (files.anim) {
          let cand = path.join(path.dirname(full), files.anim.replace(/\\/g, '/'));
          if (!exists(cand)) cand = findCaseInsensitive(path.dirname(cand), path.basename(cand)) || cand;
          if (exists(cand)) airPath = cand;
        }
        if (files.sprite) {
          let cand = path.join(path.dirname(full), files.sprite.replace(/\\/g, '/'));
          if (!exists(cand)) cand = findCaseInsensitive(path.dirname(cand), path.basename(cand)) || cand;
          if (exists(cand)) sffPath = cand;
        }
        out.push({
          entry, name: info.displayname || info.name || base, localcoord: info.localcoord || '',
          author: info.author || '', defPath: full, folder: path.dirname(full),
          portrait, portraitW, portraitH, portraitAxisX, portraitAxisY, bigPortrait, bigW, bigH, bigAxisX, bigAxisY,
          airPath, sffPath, _sffForPortrait: sffForPortrait,
          airRel: airPath ? rel(root, airPath).replace(/\//g, '\\') : '',
        });
      }
    }
  };
  if (exists(charsDir)) walk(charsDir, 0);
  // One char per folder: alternate defs in the same folder (_11, _win,
  // _unotag, backups...) are the same char, not duplicates in the list.
  // Prefer the def the roster uses, then the def matching the folder name.
  const preferred = new Set(preferredEntries.map(e => core.normKey(e)));
  const score = c => {
    const base = path.basename(c.defPath, '.def').toLowerCase();
    const folderName = path.basename(c.folder).toLowerCase();
    let n = 0;
    if (preferred.has(core.normKey(c.entry))) n += 100;
    if (base === folderName) n += 50;
    if (/(?:_11|_win|_unotag|_backup|_bak|_old|_copy| backup| cópia)$/i.test(base)) n -= 40;
    return n;
  };
  const byFolder = new Map();
  for (const c of out) {
    // Backup copies inside a char folder (chars/<char>/backup/...) are duplicates.
    const segments = rel(charsDir, c.folder).split('/').map(x => x.toLowerCase());
    if (segments.some(x => ['backup', 'backups', 'bak', 'old', 'copy', 'cópia'].includes(x)) &&
        !preferred.has(core.normKey(c.entry))) continue;
    const key = core.normKey(rel(charsDir, c.folder));
    const prev = byFolder.get(key);
    if (!prev || score(c) > score(prev)) byFolder.set(key, c);
  }
  return [...byFolder.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function scanStages(root) {
  const stagesDir = findCaseInsensitive(root, 'stages') || path.join(root, 'stages');
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    for (const e of listDir(dir)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.def$/i.test(e.name)) {
        let text; try { text = readText(full); } catch { continue; }
        const def = core.parseDef(text);
        if (!def.stageinfo && !def.bgdef && !def.camerainfo) continue;
        const stage = core.parseStage(text);
        // Previews são caros (decodificar sprites do .sff de cada stage):
        // nada é extraído aqui; o preview só é gerado sob demanda quando
        // a stage é selecionada (ipc stage:preview).
        out.push({
          entry: 'stages/' + rel(stagesDir, full),
          name: stage.name || path.basename(full, '.def'),
          author: stage.author || '', defPath: full, preview: null, previewBg: null,
        });
      }
    }
  };
  if (exists(stagesDir)) walk(stagesDir, 0);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// Extract small portraits in parallel worker threads (big rosters are IO-bound).
async function fillPortraits(chars, rosterEntries = []) {
  // Só os chars que estão na tela de seleção ganham portrait na abertura.
  // Num MUGEN pesado são centenas/milhares de .sff; o resto da lista
  // carrega o portrait sob demanda quando aparece na tela (char:small-portrait).
  const roster = new Set(rosterEntries.map(e => core.normKey(e)));
  const jobs = chars.map((c, idx) => ({ idx, sffPath: c._sffForPortrait }))
    .filter(j => j.sffPath && roster.has(core.normKey(chars[j.idx].entry)));
  for (const c of chars) { c.portraitSffPath = c._sffForPortrait || c.sffPath || null; delete c._sffForPortrait; }
  if (!jobs.length) return;
  const { Worker } = require('worker_threads');
  const n = Math.min(6, jobs.length);
  const chunks = Array.from({ length: n }, () => []);
  jobs.forEach((j, i) => chunks[i % n].push(j));
  await Promise.all(chunks.map(chunk => new Promise(resolve => {
    const w = new Worker(path.join(__dirname, 'portrait-worker.js'), { workerData: chunk });
    w.once('message', out => {
      for (const { idx, portrait: p } of out) {
        if (!p) continue;
        const c = chars[idx];
        c.portrait = p.img; c.portraitW = p.w; c.portraitH = p.h;
        c.portraitAxisX = p.axisX || 0; c.portraitAxisY = p.axisY || 0;
      }
      resolve();
    });
    w.once('error', () => resolve());
  })));
}

async function loadGame(input) {
  const { root, selectPath, systemPath, engine } = locateGame(input);
  const selectText = readText(selectPath);
  const parsed = core.parseSelect(selectText);
  const systemText = systemPath && exists(systemPath) ? readText(systemPath) : '';
  const system = systemText
    ? core.parseSystem(systemText)
    : { name: '', localcoord: [320, 240], rows: 2, columns: 5, cellSize: [27, 27], cellSpacing: [2, 2], pos: [0, 0], portraitScale: [1, 1] };
  // Motif assets for the select-screen overlay (like VSelect): background
  // sprites, cell background and random icon from the motif's system.sff.
  let motif = null;
  if (systemPath && system.sprFile) {
    const motifDir = path.dirname(systemPath);
    const resolveSpr = name => {
      if (!name) return null;
      const relPath = name.replace(/\\/g, '/');
      for (const base of [motifDir, path.join(root, 'data'), root]) {
        const cand = path.join(base, relPath);
        if (exists(cand)) return cand;
        const ci = findCaseInsensitive(path.dirname(cand), path.basename(cand));
        if (ci) return ci;
      }
      return null;
    };
    const sffPath = resolveSpr(system.sprFile);
    const bgSffPath = resolveSpr(system.bgSprFile) || sffPath;
    if (sffPath) {
      const cache = new Map();
      const get = (file, spr) => {
        if (!file || !spr) return null;
        const key = `${file}:${spr[0]},${spr[1]}`;
        if (!cache.has(key)) cache.set(key, extractSprite(file, spr[0], spr[1]));
        return cache.get(key);
      };
      const actions = core.firstActionFrames(systemText);
      const cursorSprite = c => {
        if (!c) return null;
        if (c.activeSpr) return get(sffPath, c.activeSpr);
        const frame = c.activeAnim !== null ? actions[String(c.activeAnim)] : null;
        return frame ? get(sffPath, frame.spriteno) : null;
      };
      motif = {
        bg: (system.bg || []).map(el => ({ ...el, sprite: get(bgSffPath, el.spriteno) }))
          .filter(el => el.sprite),
        cellBg: get(sffPath, system.cellBgSpr),
        randomIcon: get(sffPath, system.cellRandomSpr),
        p1Cursor: cursorSprite(system.p1Cursor),
        p2Cursor: cursorSprite(system.p2Cursor),
      };
      if (!motif.bg.length && !motif.cellBg) motif = null;
    }
  }
  const rosterEntries = parsed.cells.flatMap(c => c.type === 'slot' ? (c.chars || []).map(x => x.entry) : [c.entry]).filter(Boolean);
  const chars = loadCharsFromSelect(root, rosterEntries);
  await fillPortraits(chars, rosterEntries);
  // Ikemen animated big portraits (p1.face.anim): só o char selecionado
  // pede o primeiro frame sob demanda (ipc char:face-anim).
  return {
    root, selectPath, systemPath, engine, system, motif,
    cells: parsed.cells, extraStages: parsed.extraStages, options: parsed.options,
    chars, stages: scanStages(root),
    _parsed: parsed,
  };
}

// Keep the parse template in main so the renderer never round-trips raw text.
let current = null;

ipcMain.handle('game:open-dialog', async (_e, changing) => {
  if (changing && process.env.SHAOSELECT_CHANGE_GAME) { // dev-only recording test
    current = await loadGame(process.env.SHAOSELECT_CHANGE_GAME);
    const { _parsed, ...pub } = current;
    return pub;
  }
  const r = await dialog.showOpenDialog(win, {
    title: changing ? 'Alterar: selecionar o executável do novo MUGEN / Ikemen'
                    : 'Abrir o executável do MUGEN / Ikemen',
    properties: ['openFile'],
    filters: [{ name: 'Executável do MUGEN / Ikemen', extensions: ['exe'] },
              { name: 'Todos', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  current = await loadGame(r.filePaths[0]);
  const { _parsed, ...pub } = current;
  return pub;
});
ipcMain.handle('game:load-path', async (_e, p) => {
  current = await loadGame(p);
  const { _parsed, ...pub } = current;
  return pub;
});
ipcMain.handle('game:close', () => { current = null; return true; });
// Chars não listados: estão na pasta chars/ mas fora do select.def.
// Só carrega quando o usuário pede, numa lista separada.
// Sounds: músicas da pasta sound/. Selecionáveis = as que o jogo usa
// (bgmusic das stages do select.def e music= dos chars); o resto é
// não selecionável. Só carrega quando a aba Sounds é aberta.
ipcMain.handle('sounds:list', () => {
  if (!current) throw new Error('Nenhum jogo aberto.');
  if (current.sounds) return current.sounds;
  const soundDir = findCaseInsensitive(current.root, 'sound') || path.join(current.root, 'sound');
  const all = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    for (const e of listDir(dir)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.(mp3|ogg|wav|m4a|flac)$/i.test(e.name))
        all.push({ entry: 'sound/' + rel(soundDir, full), name: e.name.replace(/\.[^.]+$/, ''), filePath: full });
    }
  };
  if (exists(soundDir)) walk(soundDir, 0);
  const used = new Set();
  const addUsed = v => { if (v) used.add(core.normKey(String(v).replace(/\\/g, '/'))); };
  for (const c of current.cells) {
    addUsed(c.music);
    for (const ch of (c.chars || [])) addUsed(ch.music);
  }
  const byEntry = new Map(current.stages.map(st => [core.normKey(st.entry), st]));
  for (const e of current.extraStages) {
    const st = byEntry.get(core.normKey(e));
    if (!st) continue;
    try {
      const def = core.parseDef(readText(st.defPath));
      addUsed(def.bgdef && def.bgdef.bgmusic);
      addUsed(def.music && def.music.bgmusic);
    } catch {}
  }
  const isUsed = snd => used.has(core.normKey(snd.entry)) ||
    [...used].some(u => u.endsWith('/' + core.normKey(snd.entry).split('/').pop()));
  const sortByName = (a, b) => a.name.localeCompare(b.name);
  current.sounds = {
    selectable: all.filter(isUsed).sort(sortByName),
    unselectable: all.filter(snd => !isUsed(snd)).sort(sortByName),
  };
  return current.sounds;
});
ipcMain.handle('sounds:file', (_e, entry) => {
  const all = current && current.sounds ? current.sounds.selectable.concat(current.sounds.unselectable) : [];
  const snd = all.find(x => core.normKey(x.entry) === core.normKey(entry));
  if (snd) return require('url').pathToFileURL(snd.filePath).href;
  const direct = current && path.join(current.root, String(entry).replace(/\\/g, '/'));
  return direct && exists(direct) ? require('url').pathToFileURL(direct).href : null;
});
// Música da stage: lê/altera o bgmusic no .def da stage (com backup).
function stageByEntry(entry) {
  return current && current.stages.find(st => core.normKey(st.entry) === core.normKey(entry));
}
ipcMain.handle('stage:music', (_e, entry) => {
  const st = stageByEntry(entry);
  if (!st) return '';
  try {
    const def = core.parseDef(readText(st.defPath));
    return (def.music && def.music.bgmusic) || '';
  } catch { return ''; }
});
ipcMain.handle('stage:set-music', (_e, entry, soundEntry, noBackup) => {
  const st = stageByEntry(entry);
  if (!st) throw new Error('Stage não encontrada.');
  const text = readText(st.defPath);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let inMusic = false, musicAt = -1, bgAt = -1;
  lines.forEach((line, i) => {
    const sec = line.match(/^\s*\[([^\]]+)\]/);
    if (sec) { inMusic = sec[1].trim().toLowerCase() === 'music'; if (inMusic) musicAt = i; return; }
    if (inMusic && /^\s*bgmusic\s*=/i.test(line)) bgAt = i;
  });
  if (soundEntry) {
    if (bgAt >= 0) lines[bgAt] = lines[bgAt].replace(/=.*$/, '= ' + soundEntry);
    else if (musicAt >= 0) lines.splice(musicAt + 1, 0, 'bgmusic = ' + soundEntry);
    else lines.push('', '[Music]', 'bgmusic = ' + soundEntry);
  } else if (bgAt >= 0) lines.splice(bgAt, 1);
  if (!noBackup) fs.copyFileSync(st.defPath, st.defPath + '.bak-' + Date.now());
  fs.writeFileSync(st.defPath, lines.join(eol));
  if (current) current.sounds = null; // selecionáveis mudam
  return soundEntry || '';
});
// Shader da stage: sombra ([Shadow] intensity) x reflexo
// ([Reflection] intensity) no .def da stage, com backup.
function stageShaderInfo(text) {
  // Parse próprio: seção comentada (;[Reflection]) não conta, e o
  // intensity dela não pode sobrescrever o da sombra.
  const vals = {};
  let sec = '';
  for (const raw of String(text || '').split(/\r?\n/)) {
    if (/^\s*;\s*\[/.test(raw)) { sec = ''; continue; }
    const line = raw.split(';')[0].trim();
    const m = line.match(/^\[([^\]]+)\]/);
    if (m) { sec = m[1].trim().toLowerCase(); continue; }
    const kv = line.match(/^([^=]+)=(.*)$/);
    if (kv && (sec === 'shadow' || sec === 'reflection'))
      vals[sec + '.' + kv[1].trim().toLowerCase()] = kv[2].trim();
  }
  const shadow = Number(vals['shadow.intensity']) || 0;
  const reflection = Number(vals['reflection.intensity']) || 0;
  return {
    mode: reflection > 0 && shadow === 0 ? 'reflexo' : 'sombra',
    shadowIntensity: shadow,
    shadowColor: vals['shadow.color'] || '',
    shadowYscale: Number(vals['shadow.yscale']) || 0.2,
    reflectionIntensity: reflection,
  };
}
ipcMain.handle('stage:shader', (_e, entry) => {
  const st = stageByEntry(entry);
  if (!st) return stageShaderInfo('');
  try { return stageShaderInfo(readText(st.defPath)); } catch { return stageShaderInfo(''); }
});
ipcMain.handle('stage:set-shader', (_e, entry, mode, noBackup) => {
  const st = stageByEntry(entry);
  if (!st) throw new Error('Stage não encontrada.');
  const text = readText(st.defPath);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const setValue = (section, key, value) => {
    let inSec = false, secAt = -1, keyAt = -1;
    lines.forEach((line, i) => {
      const sec = line.match(/^\s*;?\s*\[([^\]]+)\]/);
      if (sec) {
        inSec = sec[1].trim().toLowerCase() === section;
        if (inSec) { secAt = i; lines[i] = '[' + sec[1].trim() + ']'; }
        return;
      }
      if (inSec && new RegExp('^\\s*' + key + '\\s*=', 'i').test(line)) keyAt = i;
    });
    if (keyAt >= 0) lines[keyAt] = lines[keyAt].replace(/=.*$/, '= ' + value);
    else if (secAt >= 0) lines.splice(secAt + 1, 0, key + ' = ' + value);
    else lines.push('', '[' + section + ']', key + ' = ' + value);
  };
  if (mode === 'reflexo') { setValue('reflection', 'intensity', 160); setValue('shadow', 'intensity', 0); }
  else { setValue('shadow', 'intensity', 160); setValue('reflection', 'intensity', 0); }
  if (!noBackup) fs.copyFileSync(st.defPath, st.defPath + '.bak-' + Date.now());
  fs.writeFileSync(st.defPath, lines.join(eol));
  try { return stageShaderInfo(readText(st.defPath)); } catch { return { mode }; }
});
// Backup do stage: .def + .sff + música num .zip em backup-stages/.
function zipFiles(files, dest) {
  const zlib = require('zlib');
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = buf => {
    let c = 0xFFFFFFFF;
    for (const b of buf) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const data = fs.readFileSync(f.path);
    const compressed = zlib.deflateRawSync(data);
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, compressed);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(compressed.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  fs.writeFileSync(dest, Buffer.concat([...chunks, centralBuf, end]));
}
ipcMain.handle('stage:backup', (_e, entry) => {
  const st = stageByEntry(entry);
  if (!st) throw new Error('Stage não encontrada.');
  const files = [{ name: path.basename(st.defPath), path: st.defPath }];
  try {
    const stage = core.parseStage(readText(st.defPath));
    if (stage.sprFile) {
      const relPath = stage.sprFile.replace(/\\/g, '/');
      const stagesDir = findCaseInsensitive(current.root, 'stages') || path.join(current.root, 'stages');
      for (const base of [path.dirname(st.defPath), stagesDir, current.root]) {
        const cand = path.join(base, relPath);
        const found = exists(cand) ? cand : findCaseInsensitive(path.dirname(cand), path.basename(cand));
        if (found) { files.push({ name: path.basename(found), path: found }); break; }
      }
    }
    const def = core.parseDef(readText(st.defPath));
    const music = def.music && def.music.bgmusic;
    if (music) {
      const musicPath = path.join(current.root, String(music).replace(/\\/g, '/'));
      if (exists(musicPath)) files.push({ name: 'sound/' + path.basename(musicPath), path: musicPath });
    }
  } catch {}
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const destDir = path.join(current.root, 'backup-stages');
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, `${path.basename(st.defPath).replace(/\.def$/i, '')}-${stamp}.zip`);
  zipFiles(files, dest);
  return { path: dest, files: files.map(f => f.name) };
});
ipcMain.handle('stage:open-def', async (_e, entry) => {
  const st = stageByEntry(entry);
  if (!st || !exists(st.defPath)) return false;
  const err = await shell.openPath(st.defPath);
  return !err;
});
ipcMain.handle('game:unlisted-chars', () => {
  if (!current) throw new Error('Nenhum jogo aberto.');
  if (!current.unlisted) {
    const listed = new Set(current.chars.map(c => core.normKey(c.entry).replace(/\.def$/i, '')));
    const roster = current.cells.flatMap(c => c.type === 'slot' ? (c.chars || []).map(x => x.entry) : [c.entry]).filter(Boolean);
    current.unlisted = scanChars(current.root, roster)
      .filter(c => !listed.has(core.normKey(c.entry).replace(/\.def$/i, '')));
    for (const c of current.unlisted) { c.portraitSffPath = c._sffForPortrait || c.sffPath || null; delete c._sffForPortrait; }
  }
  return current.unlisted;
});
ipcMain.handle('game:reload', async () => {
  if (!current) throw new Error('Nenhum jogo aberto.');
  current = await loadGame(current.root);
  const { _parsed, ...pub } = current;
  return pub;
});
ipcMain.handle('char:face-anim', (_e, entry, anim) => {
  const c = current && current.chars.find(x => core.normKey(x.entry) === core.normKey(entry));
  if (!c || !c.airPath || !c.sffPath || anim === null || anim === undefined) return null;
  try {
    const action = core.parseAir(readText(c.airPath)).find(a => a.action === Number(anim));
    const frame = action && action.frames[0];
    const spr = frame && extractSprite(c.sffPath, frame.group, frame.index);
    if (!spr) return null;
    return { img: spr.img, w: spr.w, h: spr.h, axisX: spr.axisX, axisY: spr.axisY,
      x: frame.x, y: frame.y, flip: frame.flip };
  } catch { return null; }
});
ipcMain.handle('game:save', (_e, { cells, extraStages, rows, columns, cellSize, pos, saveGrid }) => {
  if (!current) throw new Error('Nenhum jogo aberto.');
  // Salvar writes select.def directly, without making a backup.
  // Backup is only made by the Backup button.
  const text = core.serializeSelect(current._parsed, cells, extraStages);
  fs.writeFileSync(current.selectPath, text, 'utf8');
  if (saveGrid && current.systemPath && exists(current.systemPath)) {
    fs.writeFileSync(current.systemPath,
      core.serializeSystemGrid(readText(current.systemPath), rows, columns, cellSize, pos), 'utf8');
  }
  // Refresh template from what we just wrote.
  current._parsed = core.parseSelect(text);
  current.cells = cells; current.extraStages = extraStages;
  return { selectPath: current.selectPath };
});
ipcMain.handle('game:face-display', (_e, { mode, anim }) => {
  if (!current || !current.systemPath) throw new Error('Nenhum jogo aberto.');
  fs.writeFileSync(current.systemPath,
    core.setSystemFaceDisplay(readText(current.systemPath), mode, anim), 'utf8');
  for (const f of [current.system.p1Face, current.system.p2Face]) {
    if (!f) continue;
    f.anim = mode === 'anim' ? Math.round(Number(anim) || 0) : null;
    f.spr = [9000, 1];
  }
  return { mode, anim: Math.round(Number(anim) || 0) };
});
ipcMain.handle('app:open-external', async (_e, url) => {
  const allowed = [
    'https://www.youtube.com/@OShaolindois',
    'https://www.youtube.com/@ShaoMugen',
    'https://discord.gg/aphQkbTnHG',
    'https://discord.gg/t9BaUFasvk',
    'https://x.com/oshaolindo',
    'https://livepix.gg/shaolin',
    'https://www.andersonkenya1.net/profile/75724-shaolin/',
  ];
  if (!allowed.includes(url)) return false;
  await shell.openExternal(url);
  return true;
});
ipcMain.handle('game:backup', () => {
  if (!current) throw new Error('Nenhum jogo aberto.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const made = [];
  for (const file of [current.selectPath]) {
    if (file && exists(file)) {
      const dest = `${file}.bak-${stamp}`;
      fs.copyFileSync(file, dest);
      made.push(dest);
    }
  }
  return { made };
});
ipcMain.handle('game:import-chars', async () => {
  if (!current) throw new Error('Abra o jogo primeiro.');
  const r = await dialog.showOpenDialog(win, {
    title: 'Importar pasta(s) de char para chars/', properties: ['openDirectory', 'multiSelections'],
  });
  if (r.canceled) return null;
  const charsDir = findCaseInsensitive(current.root, 'chars') || path.join(current.root, 'chars');
  fs.mkdirSync(charsDir, { recursive: true });
  const imported = [], skipped = [];
  for (const src of r.filePaths) {
    const dest = path.join(charsDir, path.basename(src));
    if (exists(dest)) { skipped.push(path.basename(src)); continue; }
    fs.cpSync(src, dest, { recursive: true });
    imported.push(path.basename(src));
  }
  const added = loadCharsFromSelect(current.root, imported)
    .filter(c => !current.chars.some(x => core.normKey(x.entry) === core.normKey(c.entry)));
  await fillPortraits(added, added.map(c => c.entry));
  current.chars = current.chars.concat(added).sort((a, b) => a.name.localeCompare(b.name));
  return { imported, skipped, chars: current.chars };
});
ipcMain.handle('game:import-stages', async () => {
  if (!current) throw new Error('Abra o jogo primeiro.');
  const r = await dialog.showOpenDialog(win, {
    title: 'Importar stage (.def e arquivos dela)', properties: ['openFile', 'multiSelections'],
  });
  if (r.canceled) return null;
  const stagesDir = findCaseInsensitive(current.root, 'stages') || path.join(current.root, 'stages');
  fs.mkdirSync(stagesDir, { recursive: true });
  const imported = [], skipped = [];
  for (const src of r.filePaths) {
    const dest = path.join(stagesDir, path.basename(src));
    if (exists(dest)) { skipped.push(path.basename(src)); continue; }
    fs.copyFileSync(src, dest); imported.push(path.basename(src));
  }
  current.stages = scanStages(current.root);
  return { imported, skipped, stages: current.stages };
});
ipcMain.handle('game:import-paths', async (_e, paths) => {
  if (!current) throw new Error('Abra o jogo primeiro.');
  const charsDir = findCaseInsensitive(current.root, 'chars') || path.join(current.root, 'chars');
  const stagesDir = findCaseInsensitive(current.root, 'stages') || path.join(current.root, 'stages');
  fs.mkdirSync(charsDir, { recursive: true });
  fs.mkdirSync(stagesDir, { recursive: true });
  const chars = [], stages = [], skipped = [];
  for (const src of paths || []) {
    if (!src || !exists(src)) continue;
    const base = path.basename(src);
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
      const dest = path.join(charsDir, base);
      if (path.resolve(src) === path.resolve(dest)) { chars.push(base); continue; }
      if (exists(dest)) { skipped.push(base); continue; }
      fs.cpSync(src, dest, { recursive: true });
      chars.push(base);
    } else if (/\.(def|sff|snd|mp3|ogg|wav)$/i.test(base)) {
      const dest = path.join(stagesDir, base);
      if (path.resolve(src) !== path.resolve(dest)) {
        if (exists(dest)) { skipped.push(base); continue; }
        fs.copyFileSync(src, dest);
      }
      if (/\.def$/i.test(base)) stages.push(base);
    } else skipped.push(base);
  }
  const added = loadCharsFromSelect(current.root, chars)
    .filter(c => !current.chars.some(x => core.normKey(x.entry) === core.normKey(c.entry)));
  await fillPortraits(added, added.map(c => c.entry));
  current.chars = current.chars.concat(added).sort((a, b) => a.name.localeCompare(b.name));
  current.stages = scanStages(current.root);
  return { chars, stages, skipped, allChars: current.chars, allStages: current.stages };
});
ipcMain.handle('game:open-file', async (_e, which) => {
  if (!current) return false;
  const map = {
    select: current.selectPath, system: current.systemPath,
    cfg: findCaseInsensitive(path.join(current.root, 'data'), 'mugen.cfg') ||
         path.join(current.root, 'save', 'config.json'),
    root: current.root,
  };
  const p = map[which];
  if (!p || !exists(p)) return false;
  if (which === 'root') shell.openPath(p); else shell.openPath(p);
  return true;
});
// ---- MugenHook integration ----
function hookPaths() {
  if (!current) return null;
  const root = current.root;
  return {
    root,
    ini: findCaseInsensitive(root, 'mugenhook.ini') || path.join(root, 'mugenhook.ini'),
    asi: findCaseInsensitive(root, 'MugenHook.asi'),
    cfgDir: findCaseInsensitive(root, 'cfg') || path.join(root, 'cfg'),
  };
}
ipcMain.handle('hook:get', () => {
  const hp = hookPaths();
  if (!hp) throw new Error('Nenhum jogo aberto.');
  const iniText = exists(hp.ini) ? readText(hp.ini) : '';
  const mode = Number(core.getIniFlag(iniText, 'iAnimatedPortraitsOperationType')) === 1 ? 1 : 0;
  const datPath = path.join(hp.cfgDir, 'animatedPortraits.dat');
  const entries = exists(datPath) ? core.parseAnimatedPortraits(readText(datPath), mode) : [];
  return {
    installed: !!hp.asi, hasIni: exists(hp.ini), hasCfg: exists(datPath), mode, entries,
    flags: {
      animatedPortraits: /^true$/i.test(core.getIniFlag(iniText, 'bHookAnimatedPortraits') || ''),
      selectAnimations: /^true$/i.test(core.getIniFlag(iniText, 'bEnableSelectAnimations') || ''),
      animationScale: /^true$/i.test(core.getIniFlag(iniText, 'bEnableAnimationScale') || ''),
      animationLoop: /^true$/i.test(core.getIniFlag(iniText, 'bEnableAnimationLoop') || ''),
    },
  };
});
ipcMain.handle('hook:save-entry', (_e, { entry, sprites, enableFlags, face }) => {
  const hp = hookPaths();
  if (!hp) throw new Error('Nenhum jogo aberto.');
  fs.mkdirSync(hp.cfgDir, { recursive: true });
  const iniText = exists(hp.ini) ? readText(hp.ini) : '';
  const mode = Number(core.getIniFlag(iniText, 'iAnimatedPortraitsOperationType')) === 1 ? 1 : 0;
  const datPath = path.join(hp.cfgDir, 'animatedPortraits.dat');
  const datText = exists(datPath) ? readText(datPath)
    : '; ermaccer mugenhook - animated portraits\r\n';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backups = [];
  for (const f of [datPath, path.join(hp.cfgDir, 'frameLoader.dat'), hp.ini]) {
    if (exists(f)) { const b = `${f}.bak-${stamp}`; fs.copyFileSync(f, b); backups.push(b); }
  }
  fs.writeFileSync(datPath, core.upsertAnimatedPortrait(datText, entry, mode), 'utf8');
  const framePath = path.join(hp.cfgDir, 'frameLoader.dat');
  const frameText = exists(framePath) ? readText(framePath) : '; ermaccer mugenhook - frame loader\r\n';
  fs.writeFileSync(framePath, core.ensureFrameLoader(frameText, sprites || []), 'utf8');
  if (enableFlags) {
    let ini = iniText;
    ini = core.setIniFlag(ini, 'bHookAnimatedPortraits', 'true');
    ini = core.setIniFlag(ini, 'bEnableSelectAnimations', 'true');
    ini = core.setIniFlag(ini, 'bEnableAnimationScale', 'true');
    ini = core.setIniFlag(ini, 'bEnableAnimationLoop', 'true');
    fs.writeFileSync(hp.ini, ini, 'utf8');
  }
  if (face && current.systemPath && exists(current.systemPath)) {
    const b = `${current.systemPath}.bak-${stamp}`;
    fs.copyFileSync(current.systemPath, b); backups.push(b);
    fs.writeFileSync(current.systemPath,
      core.setSystemFace(readText(current.systemPath), face.offset, face.scale), 'utf8');
    current.system = core.parseSystem(readText(current.systemPath));
  }
  return { mode, backups, datPath, framePath, installed: !!hp.asi };
});
function charByEntryMain(entry) {
  return current && current.chars.find(c => core.normKey(c.entry) === core.normKey(entry));
}
ipcMain.handle('char:actions', (_e, entry) => {
  const c = charByEntryMain(entry);
  if (!c || !c.airPath) return { actions: [], airRel: c ? c.airRel : '' };
  const actions = core.parseAir(readText(c.airPath))
    .map(a => ({ action: a.action, frames: a.frames.length }));
  return { actions, airRel: c.airRel };
});
ipcMain.handle('char:anim-frames', (_e, { entry, action }) => {
  const c = charByEntryMain(entry);
  if (!c || !c.airPath || !c.sffPath) return { frames: [], sprites: [] };
  const act = core.parseAir(readText(c.airPath)).find(a => a.action === Number(action));
  if (!act) return { frames: [], sprites: [] };
  const cache = new Map();
  const frames = act.frames.slice(0, 120).map(f => {
    const key = `${f.group},${f.index}`;
    if (!cache.has(key)) cache.set(key, extractSprite(c.sffPath, f.group, f.index));
    const spr = cache.get(key);
    return { ...f, img: spr ? spr.img : null, w: spr ? spr.w : 0, h: spr ? spr.h : 0,
      axisX: spr ? spr.axisX : 0, axisY: spr ? spr.axisY : 0 };
  });
  return { frames, loopStart: act.loopStart,
    sprites: [...new Set(act.frames.map(f => `${f.group} ${f.index}`))].map(s => s.split(' ').map(Number)) };
});
ipcMain.handle('char:backup', (_e, entry) => {
  const c = charByEntryMain(entry);
  if (!c || !c.folder || !exists(c.folder)) throw new Error('Não achei a pasta desse char.');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dest = path.join(current.root, 'backup-chars', `${path.basename(c.folder)}-${stamp}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(c.folder, dest, { recursive: true });
  return { path: dest };
});
ipcMain.handle('char:save-portraits', (_e, { entry, portraits }) => {
  const c = charByEntryMain(entry);
  if (!c || !c.sffPath || !exists(c.sffPath)) throw new Error('Não achei o .sff desse char.');
  const list = (portraits || []).map(p => ({
    item: Number(p.item), w: Number(p.w), h: Number(p.h),
    axisX: Number(p.axisX) || 0, axisY: Number(p.axisY) || 0,
    rgba: Buffer.from(p.rgba, 'base64'),
  }));
  for (const p of list) {
    if (![0, 1].includes(p.item) || p.w < 1 || p.h < 1 || p.w > 4096 || p.h > 4096 ||
        p.rgba.length < p.w * p.h * 4) throw new Error('Imagem de portrait inválida.');
  }
  return replacePortraits(c.sffPath, list);
});
ipcMain.handle('char:open-def', async (_e, entry) => {
  const c = charByEntryMain(entry);
  if (!c || !c.defPath || !exists(c.defPath)) return false;
  const err = await shell.openPath(c.defPath);
  return !err;
});
ipcMain.handle('app:version', () => VERSION);
ipcMain.handle('char:small-portrait', (_e, entry) => {
  const all = current ? current.chars.concat(current.unlisted || []) : [];
  const c = all.find(x => core.normKey(x.entry) === core.normKey(entry));
  const sff = c && (c.portraitSffPath || c.sffPath);
  if (!sff) return null;
  return extractSprite(sff, 9000, 0) || extractSprite(sff, 9000, 1);
});
ipcMain.handle('char:big-portrait', (_e, entry) => {
  const c = current && current.chars.find(x => core.normKey(x.entry) === core.normKey(entry));
  if (!c || !c.sffPath) return null;
  return extractSprite(c.sffPath, 9000, 1);
});
ipcMain.handle('stage:preview', (_e, entry) => {
  const st = current && current.stages.find(x => x.entry === entry);
  if (!st) return null;
  const text = readText(st.defPath);
  const stage = core.parseStage(text);
  if (!stage.sprFile) return null;
  const relPath = stage.sprFile.replace(/\\/g, '/');
  const stagesDir = findCaseInsensitive(current.root, 'stages') || path.join(current.root, 'stages');
  let sff = null;
  for (const base of [path.dirname(st.defPath), stagesDir, current.root]) {
    const cand = path.join(base, relPath);
    if (exists(cand)) { sff = cand; break; }
    const ci = findCaseInsensitive(path.dirname(cand), path.basename(cand));
    if (ci) { sff = ci; break; }
  }
  if (!sff) return null;
  const cache = new Map();
  const spriteOf = spriteno => {
    const key = spriteno.join(',');
    if (!cache.has(key)) cache.set(key, extractSprite(sff, spriteno[0], spriteno[1]));
    return cache.get(key);
  };
  const els = stage.bg.slice(0, 96).map(el => {
    const frames = el.animFrames && el.animFrames.length > 1
      ? el.animFrames.map(f => ({ ...f, sprite: spriteOf(f.spriteno) })).filter(f => f.sprite)
      : null;
    return { ...el, sprite: spriteOf(el.spriteno), frames: frames && frames.length > 1 ? frames : null };
  }).filter(el => el.sprite);
  return els.length ? { localcoord: stage.localcoord, xscale: stage.xscale, yscale: stage.yscale,
    bgClearColor: stage.bgClearColor, cameraStart: stage.cameraStart, elements: els } : null;
});
ipcMain.handle('app:initial', () => ({ game: process.env.SHAOSELECT_GAME || '', view: process.env.SHAOSELECT_VIEW || '', testEdit: process.env.SHAOSELECT_TEST_EDIT || '', select: process.env.SHAOSELECT_SELECT || '', menu: process.env.SHAOSELECT_MENU || '', edit: process.env.SHAOSELECT_EDIT || '', importPaths: process.env.SHAOSELECT_IMPORT || '', lang: process.env.SHAOSELECT_LANG || '', theme: process.env.SHAOSELECT_THEME || '', picker: process.env.SHAOSELECT_PICKER || '', unlisted: process.env.SHAOSELECT_UNLISTED || '', scrollTest: process.env.SHAOSELECT_SCROLLTEST || '' }));
