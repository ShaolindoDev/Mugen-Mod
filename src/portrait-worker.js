'use strict';
const { parentPort, workerData } = require('worker_threads');
const { extractSprite } = require('./sff');
const out = workerData.map(({ idx, sffPath }) => {
  const p = extractSprite(sffPath, 9000, 0) || extractSprite(sffPath, 9000, 1);
  return { idx, portrait: p };
});
parentPort.postMessage(out);
