/* global document, window, getComputedStyle, NodeFilter */ // funções corridas no browser por page.evaluate
// Auditoria do gutter lateral no celular (DEC-307).
//
// Classe do defeito: margens laterais que se somam em camadas (gutter do shell + padding da
// tela ou da área de rolagem + padding do cartão + padding da linha). Regra: no celular, o texto
// de uma tela fica a um só gutter (16 px) da borda; o que é superfície vai de borda a borda.
//
// Mede, para cada texto visível dentro do <main>, a soma dos recuos à esquerda dos blocos que o
// contêm (padding + border + margin, margens negativas incluídas). O recuo dado por um irmão à
// esquerda (avatar, ícone, hora) não conta: é desenho da linha, não margem. Controlos (botão,
// chip, campo) contam a partir do bloco onde estão, não do seu padding interno.
//
// Uso: com `npm run dev` (AUTH_MODE=synthetic) a correr,
//   node scripts/audit-mobile-gutter.mjs [--base http://localhost:5173] [--json]
// Sai com código 1 se houver violações (texto além de 20 px, ou a menos de 12 px da borda).
import { chromium } from "playwright";

const args = process.argv.slice(2);
const base = args.includes("--base")
  ? args[args.indexOf("--base") + 1]
  : "http://localhost:5173";
const asJson = args.includes("--json");
const tenant = process.env.AUDIT_TENANT ?? "tenant_dec0de000000000000000001";
const persona = process.env.AUDIT_PERSONA ?? "user_synth_owner_a";
/** Gutter do celular (--space-4) mais a borda de 1 px e arredondamento. */
const LIMIT = 20;
/**
 * Recuos que alinham com outra coluna, não com a borda: a régua das horas por baixo das faixas
 * da agenda começa onde começam as barras. Cada entrada aqui precisa desse motivo.
 */
const ALIGNED = [".agenda-lanes-ticks"];

const T = `/c/${tenant}`;
// O Início fica de fora: pela DEC-331 (Paulo, 15/12/2026) os cartões dele flutuam com 16 px de
// margem e o texto fica a 32–34 px da borda, como no canvas «Início animado com o boneco».
const routes = [
  `${T}/conversas`,
  `${T}/acompanhamento`,
  `${T}/agenda`,
  `${T}/agenda?date=2026-12-14`,
  `${T}/agenda/semana`,
  `${T}/agenda/agendar`,
  `${T}/clientes`,
  `${T}/clinica`,
  `${T}/clinica/conferir`,
  `${T}/clinica/servicos`,
  `${T}/clinica/servicos/palavras`,
  `${T}/clinica/horarios`,
  `${T}/clinica/recursos`,
  `${T}/clinica/recursos/salas`,
  `${T}/clinica/equipe`,
  `${T}/clinica/assistente`,
  `${T}/clinica/assistente/protecoes`,
  `${T}/clinica/assistente/avaliacoes`,
  `${T}/clinica/conhecimento`,
  `${T}/clinica/recebimento`,
  `${T}/clinica/whatsapp`,
  `${T}/avisos`,
];

function measure([limit, aligned]) {
  const main = document.querySelector(".panel-shell-main");
  if (!main) return { texts: 0, violations: [] };
  const CONTROL =
    'button, a, input, select, textarea, [role="button"], [role="tab"], [role="radio"], [role="option"], [role="switch"], [role="checkbox"], [role="link"], [class*="btn"], [class*="chip"], [class*="pill"], [class*="tag"], [class*="badge"]';
  /** Dentro de uma faixa que rola para os lados (dias, chips), o início pode estar fora de vista. */
  const hScrolled = (node, root) => {
    for (let a = node; a && a !== root; a = a.parentElement) {
      const ox = getComputedStyle(a).overflowX;
      if ((ox === "auto" || ox === "scroll") && a.scrollWidth > a.clientWidth)
        return true;
    }
    return false;
  };
  const out = [];
  let texts = 0;
  const seen = new Set();
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode;
    if (!t.textContent.trim()) continue;
    const el = t.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    if (el.closest(".panel-area:not([data-active])")) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    const rect = range.getClientRects()[0];
    if (
      !rect ||
      rect.width < 1 ||
      rect.left >= window.innerWidth ||
      rect.right <= 0
    )
      continue;
    if (el.closest(".panel-sr-only")) continue;
    if (aligned.some((sel) => el.closest(sel))) continue;
    texts++;
    // Começa no bloco onde o controlo está (o padding do próprio controlo é interno).
    let start = el;
    for (
      let c = el.closest(CONTROL);
      c && main.contains(c);
      c = c.parentElement?.closest(CONTROL)
    ) {
      start = c.parentElement;
    }
    let inset = 0;
    const chain = [];
    for (let e = start; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      // Ladrilho lado a lado, ou caixa pintada dentro de outra superfície (poço, balão, pílula):
      // o padding de dentro é desenho da peça, não margem da tela. Conta só onde a peça está.
      const box = e.getBoundingClientRect();
      const painted = (x) => {
        const c = getComputedStyle(x);
        return (
          c.backgroundColor !== "rgba(0, 0, 0, 0)" ||
          parseFloat(c.borderLeftWidth) > 0
        );
      };
      let inner = false;
      if (e !== main && painted(e)) {
        inner = box.width < window.innerWidth * 0.8;
        for (
          let a = e.parentElement;
          !inner && a && a !== main;
          a = a.parentElement
        )
          inner = painted(a);
      }
      if (inner) {
        inset = parseFloat(cs.marginLeft) || 0;
        chain.length = 0;
        if (inset)
          chain.unshift(
            `${e.className.split?.(/\s+/)[0] ?? e.tagName}:${Math.round(inset)}m`,
          );
        continue;
      }
      // Lista com marcadores: o recuo é o lugar do marcador.
      const marker =
        /^(OL|UL)$/.test(e.tagName) &&
        [...e.children].some(
          (li) =>
            getComputedStyle(li).display === "list-item" &&
            getComputedStyle(li).listStyleType !== "none",
        );
      if (!marker && cs.display !== "inline" && cs.display !== "contents") {
        const v =
          (parseFloat(cs.paddingLeft) || 0) +
          (parseFloat(cs.borderLeftWidth) || 0) +
          (parseFloat(cs.marginLeft) || 0);
        if (Math.abs(v) >= 1) {
          inset += v;
          const cls =
            (typeof e.className === "string" &&
              e.className.split(/\s+/).filter(Boolean)[0]) ||
            e.tagName.toLowerCase();
          chain.unshift(`${cls}:${Math.round(v)}`);
        }
      }
      if (e === main) break;
    }
    if (inset > limit) {
      out.push({
        inset: Math.round(inset),
        text: t.textContent.trim().slice(0, 32),
        chain: chain.join(" > "),
      });
    } else if (rect.left < 12 && !hScrolled(el, main)) {
      // O defeito ao contrário: texto colado à borda (uma faixa sem o gutter por dentro).
      out.push({
        inset: Math.round(rect.left),
        text: t.textContent.trim().slice(0, 32),
        chain: `colado à borda :: ${chain.join(" > ")}`,
      });
    }
  }
  return { texts, violations: out };
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
await context.addInitScript(
  ([id, t]) => {
    sessionStorage.setItem("tredane.synthUserId", id);
    sessionStorage.setItem("tredane.activeTenantId", t);
  },
  [persona, tenant],
);
const page = await context.newPage();
// Telas com id: a primeira conversa, a primeira ficha de cliente e o primeiro horário da agenda.
for (const [list, pattern] of [
  [`${T}/conversas`, /\/conversas\/[^/?]+$/],
  [`${T}/clientes`, /\/clientes\/[^/?]+$/],
  [`${T}/acompanhamento`, /\/acompanhamento\/[^/?]+$/],
]) {
  await page.goto(base + list, { waitUntil: "domcontentloaded" });
  await page
    .waitForSelector(".panel-shell-main", { timeout: 20000 })
    .catch(() => {});
  await page.waitForTimeout(2500);
  let href = await page.evaluate(
    (src) =>
      [...document.querySelectorAll("a[href]")]
        .map((a) => a.getAttribute("href"))
        .find((h) => new RegExp(src).test(h)),
    pattern.source,
  );
  if (!href) {
    // As linhas das listas são botões: abre a primeira e guarda o endereço a que chegou.
    const row = page
      .locator(
        ".panel-shell-main :is(.inbox-row, .acomp-m-line) button, .panel-shell-main button.inbox-row",
      )
      .first();
    if (await row.count()) {
      await row.click().catch(() => {});
      await page.waitForTimeout(1500);
      const url = new URL(page.url());
      if (pattern.test(url.pathname)) href = url.pathname;
    }
  }
  if (href) routes.push(href);
  else console.log(`(sem tela com id a partir de ${list.replace(T, "")})`);
}
const report = [];
for (const path of routes) {
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page
    .waitForSelector(".panel-shell-main", { timeout: 20000 })
    .catch(() => {});
  await page.waitForTimeout(2500);
  // Mede a tela já carregada: o estado «Abrindo…» é passageiro e centrado.
  await page
    .waitForFunction(
      () => !document.querySelector(".panel-shell-main .panel-status"),
      null,
      {
        timeout: 10000,
      },
    )
    .catch(() => {});
  const first = await page.evaluate(measure, [LIMIT, ALIGNED]);
  const texts = first.texts;
  const seen = new Set(first.violations.map((v) => JSON.stringify(v)));
  const violations = [...first.violations];
  // O que só aparece aberto (um dia da Semana, uma secção recolhida) também conta: sem isto a
  // auditoria dependia de a tela abrir algo sozinha naquele dia. Abre cada secção fechada da
  // tela, uma de cada vez, e mede de novo.
  const DISCLOSURE =
    '.panel-shell-main button[aria-expanded="false"][aria-controls]:not([aria-haspopup]):not([disabled])';
  const controls = (
    await page.$$eval(DISCLOSURE, (els) => els.map((e) => e.getAttribute("aria-controls")))
  ).slice(0, 8);
  for (const id of controls) {
    const target = page.locator(
      `.panel-shell-main button[aria-expanded="false"][aria-controls="${id}"]`,
    );
    if ((await target.count()) === 0) continue;
    await target.first().click().catch(() => {});
    await page.waitForTimeout(400);
    const more = await page.evaluate(measure, [LIMIT, ALIGNED]);
    for (const v of more.violations) {
      const key = JSON.stringify(v);
      if (!seen.has(key)) {
        seen.add(key);
        violations.push(v);
      }
    }
  }
  // Agrupa pela cadeia de recuos: cada cadeia é um sítio a corrigir.
  const groups = new Map();
  for (const v of violations) {
    const g = groups.get(v.chain) ?? { ...v, n: 0 };
    g.n++;
    groups.set(v.chain, g);
  }
  report.push({
    path: path.replace(T, ""),
    texts,
    groups: [...groups.values()].sort((a, b) => b.n - a.n),
  });
}
await browser.close();

const total = report.reduce(
  (s, r) => s + r.groups.reduce((x, g) => x + g.n, 0),
  0,
);
// Uma tela sem nenhum texto não passou: não carregou (servidor errado, sessão perdida).
const empty = report.filter((r) => r.texts === 0).map((r) => r.path || "/");
if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const r of report) {
    const n = r.groups.reduce((x, g) => x + g.n, 0);
    console.log(
      `${n === 0 ? "ok " : "XX "} ${r.path || "/"}  (${r.texts} textos, ${n} acima de ${LIMIT} px)`,
    );
    for (const g of r.groups.slice(0, 12))
      console.log(`     ${g.n}× ${g.inset}px «${g.text}» :: ${g.chain}`);
  }
  console.log(`\n${total} textos acima de ${LIMIT} px da borda.`);
}
if (empty.length) {
  console.error(
    `\n${empty.length} tela(s) sem nenhum texto medido (não carregaram?): ${empty.join(", ")}`,
  );
}
process.exit(total > 0 || empty.length ? 1 : 0);
