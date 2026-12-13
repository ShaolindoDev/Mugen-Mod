// Dev-only scripted demo, injected when SHAOSELECT_RECORD=1 (screen recording).
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const caption = document.createElement('div');
  caption.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);z-index:9999;' +
    'background:#000d;color:#fff;font:700 24px "Segoe UI",sans-serif;padding:12px 26px;border-radius:14px;' +
    'border:2px solid #ffcf3f;pointer-events:none;white-space:nowrap';
  document.body.appendChild(caption);
  const say = async (text, ms = 3000) => { caption.textContent = text; await sleep(ms); };
  const dragList = async toX => {
    const r = document.querySelector('#listResizer');
    const fromX = r.getBoundingClientRect().left + 3;
    r.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: fromX }));
    for (let i = 1; i <= 20; i++) {
      r.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: fromX + (toX - fromX) * i / 20 }));
      await sleep(60);
    }
    r.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: toX }));
    await sleep(600);
  };
  for (let n = 0; n < 120 && !document.querySelector('#libCount')?.textContent.includes('4 de 4'); n++) await sleep(500);
  await say('Abrir, Alterar MUGEN e Salvar', 3000);
  await say('Arrastando a lista de chars pra direita', 1800);
  await dragList(520);
  await say('Lista de chars mais larga', 2600);
  document.querySelector('[data-view="stages"]')?.click();
  await sleep(800);
  await say('Arrastando a lista de stages pra esquerda', 1800);
  await dragList(220);
  await say('Lista de stages mais estreita', 3000);
  caption.remove();
})().catch(e => console.error(e));
