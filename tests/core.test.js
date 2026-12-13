'use strict';
const assert = require('assert');
const core = require('../src/core');
const { decodePcx, decodeRle8, rgbaToPng } = require('../src/sff');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const sample = [
  '; meu select.def', '[Characters]', '; comentário que fica',
  'Ryu, stages/templo.def, includestage=1, order=2',
  '', 'randomselect',
  'kfm/alt-kfm.def, stages/a.def, stages/b.def, music=sound/tema.mp3, exclude=1, boss=1, order=0, 3=ShinGouki',
  '; vselect-locked',
  '[ExtraStages]', 'stages/templo.def', 'stages/cidade.def',
  '[Options]', 'arcade.maxmatches = 6,1,1,0',
].join('\r\n');

const p = core.parseSelect(sample);
ok(p.cells.length === 5, 'cells: char, empty, random, char, locked empty');
ok(p.cells[0].entry === 'Ryu' && p.cells[0].order === 2 && p.cells[0].includestage === 1, 'ryu params');
ok(p.cells[1].type === 'empty' && p.cells[2].type === 'random', 'empty+random');
ok(p.cells[3].stages.length === 2 && p.cells[3].music === 'sound/tema.mp3' && p.cells[3].exclude === 1 && p.cells[3].boss === 1 && p.cells[3].order === 0, 'ikemen params');
ok(p.cells[3].extraParams.includes('3=ShinGouki'), 'match override preserved');
ok(p.cells[4].type === 'empty' && p.cells[4].locked, 'locked empty cell');
ok(p.extraStages.length === 2 && p.options['arcade.maxmatches'] === '6,1,1,0', 'stages+options');

const out = core.serializeSelect(p, p.cells, p.extraStages);
ok(out.includes('; comentário que fica'), 'comment preserved');
ok(out.includes('arcade.maxmatches = 6,1,1,0'), 'options preserved');
ok(out.includes('order=0') && out.includes('3=ShinGouki') && out.includes('vselect-locked'), 'params round-trip');
const p2 = core.parseSelect(out);
ok(JSON.stringify(p2.cells) === JSON.stringify(p.cells), 'cells round-trip identical');
ok(JSON.stringify(p2.extraStages) === JSON.stringify(p.extraStages), 'stages round-trip');

// Moving a char + adding one keeps other sections intact
const moved = p.cells.slice(); [moved[0], moved[3]] = [moved[3], moved[0]];
const out2 = core.serializeSelect(p, moved, ['stages/nova.def']);
ok(out2.indexOf('alt-kfm') < out2.indexOf('Ryu'), 'swap reflected');
ok(out2.includes('stages/nova.def') && !out2.includes('stages/cidade.def'), 'extra stages replaced');
ok(out2.includes('[Options]'), 'options still there after edit');

// No [ExtraStages] section yet
const p3 = core.parseSelect('[Characters]\nRyu\n');
ok(core.serializeSelect(p3, p3.cells, ['stages/x.def']).includes('[ExtraStages]'), 'creates ExtraStages');
const p4 = core.parseSelect('[Characters]\n[ExtraStages]\n');
ok(core.serializeSelect(p4, [{ type: 'char', entry: 'Ken', stages: [], extraParams: [] }], []).includes('Ken'), 'fills empty Characters');

// system.def
const sys = '[Info]\nname = "Motif"\nlocalcoord = 1280,720\n[Select Info]\nrows = 4\ncolumns = 8\ncell.size = 40,40\n';
const s = core.parseSystem(sys);
ok(s.rows === 4 && s.columns === 8 && s.localcoord[0] === 1280, 'system parse');
const sys2 = core.serializeSystemGrid(sys, 6, 10);
ok(/rows = 6/.test(sys2) && /columns = 10/.test(sys2) && sys2.includes('cell.size'), 'system grid rewrite');
ok(core.parseSystem('[Select Info]\nrows=2;cols\ncolumns=5\n').columns === 5, 'inline comment');

// SFF helpers: synthetic PCX 2x1 with palette, RLE8, PNG encoder
const pcx = Buffer.alloc(128 + 4 + 769);
pcx[0] = 0x0a; pcx.writeUInt16LE(1, 8); pcx.writeUInt16LE(0, 10); pcx[65] = 1; pcx.writeUInt16LE(2, 66);
pcx[128] = 1; pcx[129] = 2; // two raw pixels (indices 1 and 2)
pcx[128 + 4] = 0x0c;
pcx[128 + 4 + 1 + 3] = 255; // colour 1 = red
pcx[128 + 4 + 1 + 6 + 2] = 255; // colour 2 = blue
const img = decodePcx(pcx);
ok(img && img.w === 2 && img.rgba[0] === 255 && img.rgba[6] === 255, 'pcx decode');
ok(decodeRle8(Buffer.from([0x43, 7, 9]), 4).join(',') === '7,7,7,9', 'rle8 decode');
ok(rgbaToPng(1, 1, Buffer.from([255, 0, 0, 255])).subarray(1, 4).toString() === 'PNG', 'png encode');

// Real Ikemen GO v1.0.0 stock select.def: blank lines in the docs block are not cells
const ikemen = ['[Characters]', ' ;How to add characters', '', ' ;docs', '',
  ' ;Insert your characters below.', 'kfm_zss, stages/kfm.def', 'kfm720, stages/kfm.def, order=0',
  'randomselect', '', '[ExtraStages]', 'stages/kfm.def'].join('\n');
const pi = core.parseSelect(ikemen);
ok(pi.cells.length === 3 && pi.cells[0].entry === 'kfm_zss' && pi.cells[2].type === 'random', 'ikemen docs blanks ignored');
ok(core.serializeSelect(pi, pi.cells, pi.extraStages).includes('Insert your characters below'), 'ikemen docs preserved');

// Ikemen slot = { ... } block preserved as one cell
const slotText = '[Characters]\nslot = {\n  Ryu, order=1\n  Ken, order=2\n}\nChunLi\n';
const ps = core.parseSelect(slotText);
ok(ps.cells.length === 2 && ps.cells[0].type === 'slot' && ps.cells[0].entry === 'Ryu', 'slot parsed as one cell');
ok(core.serializeSelect(ps, ps.cells, []).includes('Ken, order=2'), 'slot block round-trip');

// Ikemen slot chars with boss/hidden/unlock + face portrait/animation choice
const slot2 = core.parseSelect('[Characters]\nslot = {\n  kfm, previous=d, next=w, boss=1, hidden=2, unlock=charCount() > 3\n  kfm720, hidden=3, boss=1\n}\n');
ok(slot2.cells[0].chars.length === 2 && slot2.cells[0].chars[0].boss === 1 &&
  slot2.cells[0].chars[0].hidden === 2 && slot2.cells[0].chars[0].unlock === 'charCount() > 3' &&
  slot2.cells[0].chars[1].hidden === 3, 'slot chars boss/hidden/unlock parsed');
const slot2Out = core.serializeSelect(slot2, slot2.cells, []);
ok(slot2Out.includes('previous=d, next=w') && slot2Out.includes('unlock=charCount() > 3'), 'slot chars round-trip');
const sysFace = '[Select Info]\np1.face.anim = 0\np2.face.anim = 0\n';
ok(core.setSystemFaceDisplay(sysFace, 'portrait', 0).includes('p1.face.spr = 9000, 1'), 'face portrait mode');
ok(core.setSystemFaceDisplay(sysFace, 'anim', 181).includes('p1.face.anim = 181'), 'face animation mode');

console.log(`core.test.js: ${n}/${n} verificações passaram`);
