/* global document, window, getComputedStyle */ // funções corridas no browser por page.evaluate
// Auditoria: elemento tocável que se confunde com o fundo (DEC-339, sobre as camadas da DEC-313).
//
// Classe do defeito: um botão, linha ou chip pintado com uma superfície (chão, afundado, cartão)
// sobre outra superfície quase igual, sem sombra nem contorno. A pessoa não vê que aquilo se
// toca; parece uma faixa de texto. Exemplo: a linha recolhida «Manhã · 4 atendidos» em
// `--color-surface-sunken` sobre o chão `--color-surface-app` (ΔE00 5,8).
//
// Regra: em repouso, todo elemento tocável com preenchimento separa-se do que está por trás por
// pelo menos um de: (a) sombra de elevação, (b) contorno com ΔE00 ≥ 7 em relação ao fundo,
// (c) preenchimento com ΔE00 ≥ 7 em relação ao fundo. 7 é o degrau mais pequeno entre duas
// camadas que a direção usa para separar o que se lê como peça: o cartão branco sobre o chão
// lilás (ΔE00 7,2). O afundado fica um degrau abaixo do chão (5,8) porque é trilho, não peça. Sem preenchimento (botão de texto ou de
// ícone) quem o identifica é a tinta, e não entra. ΔE00 em vez de contraste de luminância porque
// os tons (rosé, sálvia, âmbar) se separam pelo tom: o rosé sobre o cartão tem 1,24:1 de
// luminância mas ΔE00 11,8, e o afundado sobre o chão 1,14:1 e ΔE00 5,8.
//
// Uso: com `npm run dev` (AUTH_MODE=synthetic) a correr,
//   node scripts/audit-tap-contrast.mjs [--base http://localhost:5173] [--json] [--self-test]
// Mede cada tela a 390 e a 1440 px, no tema claro e no escuro. Sai com código 1 se houver
// violações ou se uma tela não carregar.
import { chromium } from "playwright";

const args = process.argv.slice(2);
const base = args.includes("--base")
  ? args[args.indexOf("--base") + 1]
  : "http://localhost:5173";
const asJson = args.includes("--json");
/** Autoteste: injeta o caso relatado (afundado sobre o chão) e exige que a auditoria o recuse. */
const selfTest = args.includes("--self-test");
const tenant = process.env.AUDIT_TENANT ?? "tenant_dec0de000000000000000001";
const persona = process.env.AUDIT_PERSONA ?? "user_synth_owner_a";
/** Diferença perceptual mínima (CIEDE2000) entre o que se toca e o fundo. */
const MIN_DE = 7;

const T = `/c/${tenant}`;
const routes = [
  `${T}/inicio`,
  `${T}/conversas`,
  `${T}/acompanhamento`,
  `${T}/agenda`,
  `${T}/agenda/semana`,
  `${T}/agenda/agendar`,
  `${T}/clientes`,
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
];

function measure(minDe) {
  const parse = (s) => {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const lab = ({ r, g, b }) => {
    const lin = (v) => {
      v /= 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const [R, G, B] = [lin(r), lin(g), lin(b)];
    const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
    const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
  };
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const de00 = (c1, c2) => {
    const [L1, a1, b1] = lab(c1);
    const [L2, a2, b2] = lab(c2);
    const Cb = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
    const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
    const a1p = (1 + G) * a1;
    const a2p = (1 + G) * a2;
    const C1p = Math.hypot(a1p, b1);
    const C2p = Math.hypot(a2p, b2);
    const h1 = (deg(Math.atan2(b1, a1p)) + 360) % 360;
    const h2 = (deg(Math.atan2(b2, a2p)) + 360) % 360;
    let dh = h2 - h1;
    if (C1p * C2p === 0) dh = 0;
    else if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
    const dL = L2 - L1;
    const dC = C2p - C1p;
    const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dh / 2));
    const Lb = (L1 + L2) / 2;
    const Cbp = (C1p + C2p) / 2;
    let hb = Math.abs(h1 - h2) <= 180 ? (h1 + h2) / 2 : (h1 + h2 + 360) / 2;
    if (C1p * C2p === 0) hb = h1 + h2;
    const Tt =
      1 -
      0.17 * Math.cos(rad(hb - 30)) +
      0.24 * Math.cos(rad(2 * hb)) +
      0.32 * Math.cos(rad(3 * hb + 6)) -
      0.2 * Math.cos(rad(4 * hb - 63));
    const Sl = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2);
    const Sc = 1 + 0.045 * Cbp;
    const Sh = 1 + 0.015 * Cbp * Tt;
    const dt = 30 * Math.exp(-(((hb - 275) / 25) ** 2));
    const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
    const Rt = -Math.sin(rad(2 * dt)) * Rc;
    return Math.sqrt(
      (dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh),
    );
  };
  /** Cor que se vê por trás do elemento: os antepassados pintados, compostos de cima para baixo. */
  const backdrop = (el) => {
    const layers = [];
    for (let a = el.parentElement; a; a = a.parentElement) {
      const c = parse(getComputedStyle(a).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let out = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) out = over(layers[i], out);
    return out;
  };
  /** Sombra de elevação (não anel de foco nem `inset`). */
  const elevated = (cs) =>
    cs.boxShadow !== "none" &&
    cs.boxShadow
      .split(/,(?![^(]*\))/)
      .some((s) => !/inset/.test(s) && !/\b0px 0px 0px\b/.test(s));
  const TAP =
    'button, a[href], [role="button"], [role="tab"], [role="radio"], [role="option"], [role="switch"], [role="checkbox"], [role="link"], [role="menuitem"]';
  const out = [];
  let checked = 0;
  for (const el of document.querySelectorAll(TAP)) {
    if (el.closest(".panel-shell-main") || el.closest(".panel-shell, .panel-app")) checked++;
    if (el.closest('.panel-area:not([data-active]), .panel-sr-only, [aria-hidden="true"], [inert]')) continue;
    if (el.matches(':disabled, [aria-disabled="true"], [data-disabled]')) continue;
    // Escolhido ou marcado: o estado é a diferença, e o par «escolhido / não escolhido» tem regra
    // própria (cartão branco no trilho afundado, DEC-313).
    if (el.matches('[aria-pressed="true"], [aria-selected="true"], [aria-current], [aria-checked="true"], [data-selected]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 24 || r.height < 16 || r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || Number(cs.opacity) < 0.5) continue;
    const fill = parse(cs.backgroundColor);
    if (!fill || fill.a < 0.05) continue;
    const back = backdrop(el);
    const seen = over(fill, back);
    const fillDe = de00(seen, back);
    if (fillDe >= minDe || elevated(cs)) continue;
    let edge = 0;
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if (parseFloat(cs[`border${side}Width`]) >= 1 && cs[`border${side}Style`] !== "none") {
        const bc = parse(cs[`border${side}Color`]);
        if (bc && bc.a > 0) edge = Math.max(edge, de00(over(bc, back), back));
      }
    }
    if (edge >= minDe) continue;
    const name =
      (typeof el.className === "string" && el.className.split(/\s+/).filter(Boolean)[0]) ||
      el.tagName.toLowerCase();
    const hex = (c) =>
      "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
    out.push({
      el: name,
      text: (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40),
      fill: hex(seen),
      back: hex(back),
      de: Math.round(fillDe * 10) / 10,
      edge: Math.round(edge * 10) / 10,
    });
  }
  return { checked, violations: out };
}

const browser = await chromium.launch({ headless: true });
const report = [];
for (const [width, height, theme] of [
  [390, 844, "light"],
  [390, 844, "dark"],
  [1440, 900, "light"],
  [1440, 900, "dark"],
]) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    isMobile: width < 768,
    hasTouch: width < 768,
    colorScheme: theme,
  });
  await context.addInitScript(
    ([id, t, th]) => {
      sessionStorage.setItem("tredane.synthUserId", id);
      sessionStorage.setItem("tredane.activeTenantId", t);
      localStorage.setItem("tredane-theme", th);
    },
    [persona, tenant, theme],
  );
  const page = await context.newPage();
  for (const path of routes) {
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".panel-shell-main", { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const seen = new Map();
    const add = (res) => {
      for (const v of res.violations) {
        const key = `${v.el}|${v.fill}|${v.back}`;
        const g = seen.get(key) ?? { ...v, n: 0 };
        g.n++;
        seen.set(key, g);
      }
      return res.checked;
    };
    if (selfTest) {
      // Sobre o chão (fora de qualquer cartão): o botão recolhido «Manhã» do canvas.
      const caught = await page.evaluate((minDe) => {
        const main = document.querySelector(".panel-shell-main");
        const b = document.createElement("button");
        b.className = "audit-probe";
        b.textContent = "Manhã · 4 atendidos";
        b.style.cssText =
          "position:fixed;top:120px;left:16px;width:200px;height:48px;border:0;background:var(--color-surface-sunken)";
        const host = document.createElement("div");
        host.style.cssText = "background:var(--color-surface-app)";
        host.appendChild(b);
        main.appendChild(host);
        return minDe;
      }, MIN_DE);
      const res = await page.evaluate(measure, caught);
      const ok = res.violations.some((v) => v.el === "audit-probe");
      console.log(`${ok ? "ok" : "XX"} autoteste ${width} ${theme}: o afundado sobre o chão ${ok ? "é recusado" : "PASSOU"}`);
      if (!ok) process.exitCode = 2;
      break;
    }
    let checked = add(await page.evaluate(measure, MIN_DE));
    // O que só aparece aberto (secções recolhidas) também conta.
    const DISCLOSURE =
      '.panel-shell-main button[aria-expanded="false"][aria-controls]:not([aria-haspopup]):not([disabled])';
    const ids = (await page.$$eval(DISCLOSURE, (els) => els.map((e) => e.getAttribute("aria-controls")))).slice(0, 6);
    for (const id of ids) {
      const t = page.locator(`.panel-shell-main button[aria-expanded="false"][aria-controls="${id}"]`);
      if ((await t.count()) === 0) continue;
      await t.first().click().catch(() => {});
      await page.waitForTimeout(300);
      checked += add(await page.evaluate(measure, MIN_DE));
    }
    report.push({ at: `${width} ${theme}`, path: path.replace(T, ""), checked, groups: [...seen.values()] });
  }
  await context.close();
}
await browser.close();
if (selfTest) process.exit(process.exitCode ?? 0);

const total = report.reduce((s, r) => s + r.groups.length, 0);
const empty = report.filter((r) => r.checked === 0).map((r) => `${r.at} ${r.path}`);
if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  for (const r of report) {
    if (!r.groups.length) continue;
    console.log(`XX ${r.at} ${r.path}`);
    for (const g of r.groups)
      console.log(`     ${g.n}× .${g.el} «${g.text}» ${g.fill} sobre ${g.back}: ΔE ${g.de}, contorno ${g.edge}`);
  }
  console.log(`\n${total} elemento(s) tocável(is) que se confundem com o fundo (ΔE00 < ${MIN_DE}, sem sombra nem contorno).`);
}
if (empty.length) console.error(`\nTelas sem nenhum elemento medido (não carregaram?): ${empty.join(", ")}`);
process.exit(total > 0 || empty.length ? 1 : 0);
