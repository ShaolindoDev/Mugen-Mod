'use strict';
// Windows package layout requested by shao:
//   Mugen Mod.exe   (the real app executable, at the root)
//   data\           (only loose files, no executable inside)
//   locales\  resources\
// Electron normally loads its dll/pak/dat files from beside the exe, so
// the file-name strings inside the exe are patched to short data\ names
// (same length or shorter) and the files are renamed to match.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'package.json')).version;
const unpacked = path.join(root, 'dist', 'win-unpacked');
const pkg = path.join(root, 'dist', 'win-package');
const dataDir = path.join(pkg, 'data');
fs.rmSync(pkg, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

// original name -> name inside data\
const renames = {
  'ffmpeg.dll': 'f.dll',
  'libEGL.dll': 'e.dll',
  'd3dcompiler_47.dll': 'd47.dll',
  'vk_swiftshader.dll': 'vk.dll',
  'vulkan-1.dll': 'v1.dll',
  'icudtl.dat': 'i.dat',
  'snapshot_blob.bin': 's.bin',
  'v8_context_snapshot.bin': 'v8.bin',
  'chrome_100_percent.pak': 'c100.pak',
  'chrome_200_percent.pak': 'c200.pak',
  'resources.pak': 'r.pak',
};
for (const entry of fs.readdirSync(unpacked, { withFileTypes: true })) {
  const src = path.join(unpacked, entry.name);
  if (entry.isDirectory()) fs.cpSync(src, path.join(pkg, entry.name), { recursive: true });
  else if (entry.name === 'Mugen Mod.exe') fs.copyFileSync(src, path.join(pkg, 'Mugen Mod.exe'));
  else fs.copyFileSync(src, path.join(dataDir, renames[entry.name] || entry.name));
}
// ANGLE/Vulkan load these by their original name from beside libEGL/vk json.
fs.copyFileSync(path.join(unpacked, 'vk_swiftshader.dll'), path.join(dataDir, 'vk_swiftshader.dll'));

// Patch file-name strings in the exe to point into data\.
const exePath = path.join(pkg, 'Mugen Mod.exe');
let exe = fs.readFileSync(exePath);
function patchString(from, to, utf16) {
  const enc = s => utf16 ? Buffer.from(s, 'utf16le') : Buffer.from(s, 'latin1');
  const needle = enc(from);
  const replacement = Buffer.concat([enc(to), Buffer.alloc(needle.length - enc(to).length)]);
  let count = 0, idx = 0;
  while ((idx = exe.indexOf(needle, idx)) >= 0) {
    // only standalone strings (preceded by a NUL), not substrings of longer names
    const before = utf16 ? exe[idx - 2] : exe[idx - 1];
    if (from.startsWith('chrome_') || !/[A-Za-z0-9_.-]/.test(String.fromCharCode(before || 0))) { replacement.copy(exe, idx); count++; }
    idx += needle.length;
  }
  if (!count) throw new Error(`string not found in exe: ${from}`);
  console.log(`patched ${from} -> ${to} (${count}x${utf16 ? ' utf16' : ''})`);
}
for (const [from, to] of Object.entries(renames)) {
  if (from !== 'resources.pak') patchString(from, `data\\${to}`, false);
  if (from === 'resources.pak' || from === 'vk_swiftshader.dll' || from === 'vulkan-1.dll')
    patchString(from, `data\\${to}`, true);
}
fs.writeFileSync(exePath, exe);

const zipPath = path.join(root, 'dist', `Mugen Mod-${version}-win.zip`);
fs.rmSync(zipPath, { force: true });
execFileSync('zip', ['-qr', zipPath, 'Mugen Mod.exe', 'data', 'locales', 'resources'], { cwd: pkg });
console.log('Windows package:', zipPath);
