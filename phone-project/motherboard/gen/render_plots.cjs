const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const side of ['top', 'bottom']) {
    const p = await b.newPage({ viewport: { width: 1284, height: 1092 }, deviceScaleFactor: 1 });
    await p.goto('file://' + process.argv[2] + '/placement-' + side + '.svg');
    await p.evaluate(() => { const s = document.documentElement; s.setAttribute('width', '1284'); s.setAttribute('height', '1092'); s.style.background = '#fff'; });
    await p.screenshot({ path: process.argv[3] + '/placement-' + side + '.png' });
  }
  await b.close();
})();
