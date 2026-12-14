// DEC-307 nos mocks do celular: superfície de largura inteira vai de borda a borda.
// Uso: node docs/design/tools/borda_a_borda_medir.mjs <raiz do repositório> <saída.json>
// Mede os .tmp-html/mobile (gerados por render_previews.py) e devolve, por mock, os estilos
// em linha e as classes cujos elementos são cartões de largura inteira fora de folhas e diálogos.
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const repo = process.argv[2];
const require = createRequire(path.join(repo, 'package.json'));
const { chromium } = require('playwright');
const dir = path.join(repo, 'docs/design/.tmp-html/mobile');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const result = {};
for (const f of fs.readdirSync(dir)) {
  if (f.includes('Escuro')) continue;
  const page = await ctx.newPage();
  await page.goto('file://' + path.join(dir, f));
  const found = await page.evaluate(() => {
    const out = [];
    const frame = document.body.firstElementChild;
    const fr = frame ? frame.getBoundingClientRect() : { left: 0, width: 390 };
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (cs.borderTopLeftRadius !== '20px') continue;
      const bg = cs.backgroundColor;
      if (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') continue;
      // fora de folhas, diálogos e camadas
      let a = el.parentElement, inLayer = false;
      while (a && a !== document.body) {
        const p = getComputedStyle(a).position;
        if (p === 'absolute' || p === 'fixed' || a.getAttribute('role') === 'dialog') { inLayer = true; break; }
        a = a.parentElement;
      }
      if (inLayer) continue;
      const r = el.getBoundingClientRect();
      const left = r.left - fr.left, right = fr.left + fr.width - r.right;
      const full = left > 0 && left <= 24 && Math.abs(left - right) <= 1;
      // dentro de outro cartão de 20 px não conta (é a caixa de fora que vai de borda a borda)
      let nested = false, b = el.parentElement;
      while (b && b !== document.body) {
        if (getComputedStyle(b).borderTopLeftRadius === '20px') { nested = true; break; }
        b = b.parentElement;
      }
      out.push({ style: el.getAttribute('style'), cls: el.getAttribute('class'), full: full && !nested, left: Math.round(left) });
    }
    return out;
  });
  result[f] = found;
  await page.close();
}
await browser.close();
fs.writeFileSync(process.argv[3], JSON.stringify(result, null, 1));
console.log('medidos', Object.keys(result).length);
