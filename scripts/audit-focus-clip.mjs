/* global document, window, getComputedStyle */ // funções corridas no browser por page.evaluate
// Auditoria: anel de foco de teclado cortado por um ancestral com overflow.
//
// Classe do defeito: o anel global (`.panel-root :focus-visible`, 2 px de contorno + 2 px de
// afastamento) é desenhado FORA da caixa do elemento. Se um ancestral tem `overflow` diferente de
// `visible` e a caixa do elemento encosta nesse ancestral, o anel é cortado: nas linhas de
// largura inteira de uma lista somem os lados e ficam só os cantos e a base, um «borda quebrada».
// Caso que a fez nascer: a linha da conversa aberta em Conversas (`.inbox-row`, lista com
// `overflow-x: hidden`).
//
// Regra: para cada elemento focável de cada tela, foca-o como se fosse por teclado e mede o retângulo
// do anel (caixa + afastamento + largura). Cada ancestral que corta (overflow ≠ visible) tem de
// conter o anel inteiro; senão é violação. Anel por dentro (afastamento negativo) nunca é cortado.
//
// Uso: com `npm run dev` (AUTH_MODE=synthetic) a correr,
//   node scripts/audit-focus-clip.mjs [--base http://localhost:5173] [--json] [--self-test]
// `AUDIT_ONLY=conversas` mede só essa tela. Mede a 390 e a 1440 px no tema claro. Sai com 1 se
// houver violações ou se uma tela não carregar.
import { chromium } from "playwright";

const args = process.argv.slice(2);
const base = args.includes("--base")
  ? args[args.indexOf("--base") + 1]
  : "http://localhost:5173";
const asJson = args.includes("--json");
/** Autoteste: injeta um botão de largura inteira dentro de overflow hidden e exige que seja apanhado. */
const selfTest = args.includes("--self-test");
const tenant = process.env.AUDIT_TENANT ?? "tenant_dec0de000000000000000001";
const persona = process.env.AUDIT_PERSONA ?? "user_synth_owner_a";
const T = `/c/${tenant}`;
const routes = [
  `${T}/inicio`,
  `${T}/conversas`,
  `${T}/acompanhamento`,
  `${T}/agenda`,
  `${T}/agenda/semana`,
  `${T}/agenda/agendar`,
  `${T}/clientes`,
  // Ficha de um cliente da clínica demo (DEC-358): linhas, cartões e o fim da ficha.
  `${T}/clientes/ctc_demo_beatriz`,
  `${T}/clinica`,
  `${T}/clinica/conferir`,
  `${T}/clinica/servicos`,
  `${T}/clinica/horarios`,
  `${T}/clinica/recursos`,
  `${T}/clinica/equipe`,
  `${T}/clinica/assistente`,
  `${T}/clinica/conhecimento`,
  `${T}/clinica/recebimento`,
  `${T}/avisos`,
].filter((r) => !process.env.AUDIT_ONLY || r.endsWith(`/${process.env.AUDIT_ONLY}`));

async function measure(page, inject) {
  // Uma tecla põe o browser em modalidade de teclado: `focus()` passa a casar `:focus-visible`.
  await page.keyboard.press("Shift");
  return page.evaluate((inj) => {
    if (inj) {
      const host = document.createElement("div");
      host.style.cssText = "overflow:hidden;width:300px;position:fixed;top:0;left:0;z-index:99999";
      host.innerHTML = '<button id="__selftest" style="width:100%">Linha</button>';
      document.body.appendChild(host);
    }
    const sel =
      'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [role=button]';
    const num = (v) => Number.parseFloat(v) || 0;
    const name = (el) => {
      const c = [...el.classList].slice(0, 2).join(".");
      const t = c ? "" : ` «${(el.textContent || "").trim().slice(0, 24)}»`;
      return `${el.tagName.toLowerCase()}${c ? "." + c : ""}${t}`;
    };
    const cs0opacity = (el) => Number.parseFloat(getComputedStyle(el).opacity);
    const out = [];
    let checked = 0;
    const active = document.activeElement;
    for (const el of document.querySelectorAll(sel)) {
      let r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      // O «saltar para o conteúdo» vive fora do ecrã e só aparece no foco, com o seu próprio anel.
      if (el.classList.contains("panel-skip-link")) continue;
      // Caixa de marcar/botão de opção escondido (opacidade 0): o anel é desenhado no irmão visível.
      if (cs0opacity(el) === 0) continue;
      const cs0 = getComputedStyle(el);
      if (cs0.visibility === "hidden" || cs0.display === "none") continue;
      // Como o teclado: o foco rola o elemento para a vista, e é aí que o anel se mede.
      el.focus();
      r = el.getBoundingClientRect();
      if (document.activeElement !== el || !el.matches(":focus-visible")) continue;
      const cs = getComputedStyle(el);
      const w = num(cs.outlineWidth);
      if (cs.outlineStyle === "none" || w === 0) continue;
      checked++;
      const grow = Math.max(0, num(cs.outlineOffset)) + w;
      // Offset negativo: o anel fica dentro da caixa. Offset 0: fica colado por fora, w px.
      const outerGrow = num(cs.outlineOffset) < 0 ? 0 : grow;
      const ring = {
        l: r.left - outerGrow,
        t: r.top - outerGrow,
        r: r.right + outerGrow,
        b: r.bottom + outerGrow,
      };
      if (outerGrow === 0) continue;
      // Fora da janela não se vê; elemento fixo não é cortado pelo overflow dos ancestrais.
      if (r.top >= window.innerHeight || r.bottom <= 0 || cs.position === "fixed") continue;
      for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
        const ac = getComputedStyle(a);
        const clips = [ac.overflowX, ac.overflowY].some((v) => v !== "visible");
        if (!clips) continue;
        const ar = a.getBoundingClientRect();
        const bx = num(ac.borderLeftWidth);
        const by = num(ac.borderTopWidth);
        const clip = {
          l: ar.left + bx,
          t: ar.top + by,
          r: ar.right - num(ac.borderRightWidth),
          b: ar.bottom - num(ac.borderBottomWidth),
        };
        // Ancestral de 1 px com overflow: padrão «visualmente escondido» (a caixa de marcar do React Aria); o anel é do irmão visível.
        if (clip.r - clip.l < 4 || clip.b - clip.t < 4) break;
        const cutX = ac.overflowX !== "visible" && (ring.l < clip.l - 0.5 || ring.r > clip.r + 0.5);
        const cutY = ac.overflowY !== "visible" && (ring.t < clip.t - 0.5 || ring.b > clip.b + 0.5);
        // O elemento fora do clip (rolado para fora) não conta: só o que está visível.
        const visible = r.right > clip.l && r.left < clip.r && r.bottom > clip.t && r.top < clip.b;
        if ((cutX || cutY) && visible) {
          out.push({
            el: name(el),
            by: name(a),
            sides: `${cutX ? "x" : ""}${cutY ? "y" : ""}`,
          });
          break;
        }
      }
    }
    active?.focus?.({ preventScroll: true });
    return { checked, violations: out };
  }, inject);
}

const browser = await chromium.launch();
let failed = false;
let loadFailed = false;
const report = [];

if (selfTest) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.setContent("<!doctype html><body></body>");
  await page.addStyleTag({
    content: ":focus-visible{outline:2px solid #50f;outline-offset:2px}",
  });
  const res = await measure(page, true);
  await browser.close();
  const ok = res.violations.some((v) => v.el.includes("button"));
  console.log(ok ? "autoteste ok: o botão cortado foi apanhado" : "AUTOTESTE FALHOU: não apanhou");
  process.exit(ok ? 0 : 1);
}

for (const [width, height] of [
  [390, 844],
  [1440, 900],
]) {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: width < 768,
    hasTouch: width < 768,
    colorScheme: "light",
  });
  await context.addInitScript(
    ([id, t]) => {
      sessionStorage.setItem("tredane.synthUserId", id);
      sessionStorage.setItem("tredane.activeTenantId", t);
      localStorage.setItem("tredane-theme", "light");
    },
    [persona, tenant],
  );
  const page = await context.newPage();
  for (const path of routes) {
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    const loaded = await page
      .waitForSelector(".panel-shell-main", { timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    if (!loaded) {
      loadFailed = true;
      console.error(`NÃO CARREGOU ${width}px ${path}`);
      continue;
    }
    await page.waitForTimeout(2500);
    // Nas Conversas, abre a primeira para medir também a linha «ativa».
    if (path.endsWith("/conversas")) {
      await page.locator(".panel-shell-main .inbox-row").first().click().catch(() => {});
      await page.waitForTimeout(1000);
    }
    const res = await measure(page, false);
    const seen = new Map();
    for (const v of res.violations) {
      const k = `${v.el}|${v.by}|${v.sides}`;
      seen.set(k, { ...v, n: (seen.get(k)?.n ?? 0) + 1 });
    }
    for (const v of seen.values()) {
      failed = true;
      report.push({ width, path: path.replace(T, ""), ...v });
    }
    if (!asJson) console.log(`${width}px ${path.replace(T, "")}: ${res.checked} focáveis, ${seen.size} grupos cortados`);
  }
  await context.close();
}
await browser.close();

if (asJson) console.log(JSON.stringify(report, null, 2));
else
  for (const v of report)
    console.log(`CORTADO ${v.width}px ${v.path}: ${v.el} (×${v.n}) por ${v.by} [${v.sides}]`);
process.exit(failed || loadFailed ? 1 : 0);
