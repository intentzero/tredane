// Refaz cliente/previews/*.png a partir de cliente/*.html, 390×844, só a janela.
// Uso: node docs/design/tools/shot_cliente.mjs <raiz do repositório>  (chamado por render_previews.py)
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const repo = process.argv[2];
const require = createRequire(path.join(repo, 'package.json'));
const { chromium } = require('playwright');
const dir = path.join(repo, 'docs/design/cliente');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.html'))) {
  const page = await ctx.newPage();
  await page.goto('file://' + path.join(dir, f));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(dir, 'previews', f.replace('.html', '.png')) });
  await page.close();
}
await browser.close();
console.log('cliente ok');
