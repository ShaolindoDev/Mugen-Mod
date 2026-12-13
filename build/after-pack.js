'use strict';
// Put the Mugen Mod gear icon into the Windows executable itself.
// electron-builder would need Wine/rcedit for this on Linux, so do it with
// the pure-JS resedit copy in tools/icon after packing, before zipping.
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const iconPath = path.join(__dirname, 'icon.ico');
  const { pathToFileURL } = require('url');
  const ResEdit = await import(pathToFileURL(path.join(__dirname, '..', 'tools', 'icon', 'node_modules', 'resedit', 'dist', 'index.js')).href);
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = groups.length ? groups[0].id : 101;
  const lang = groups.length ? groups[0].lang : 1033;
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries, groupId, lang, iconFile.icons.map(item => item.data));
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • executable icon set from build/icon.ico (${exeName})`);
};
