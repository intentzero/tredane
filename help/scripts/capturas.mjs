#!/usr/bin/env node
/**
 * Capturas de tela da central de ajuda (390×844, celular primeiro).
 *
 * Fotografa o painel a correr localmente com a clínica demo fictícia
 * («Clínica Bella Pele (demo)»: contatos com DDD 00, nada real) e grava em
 * help/src/assets/capturas/<nome>.png. Sem WhatsApp: localmente a tela mostra
 * o aviso «Só em testes» da conexão simulada, que não existe para a clínica. Ver «Capturas de tela» em docs/product/ajuda.md.
 *
 * Antes (na raiz do repositório, uma vez):
 *   1. npm run db:migrate:local && npm run db:seed:local
 *   2. semear a clínica demo localmente (ver docs/product/ajuda.md)
 *   3. npm run dev   (painel em http://localhost:5173, auth sintético)
 * Depois, em help/:
 *   npm run capturas            # todas
 *   npm run capturas -- agenda  # só as que têm «agenda» no nome
 */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = process.env.CAPTURAS_URL ?? 'http://localhost:5173'
const TENANT = 'tenant_dec0de000000000000000001'
const OWNER = 'user_synth_owner_a'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'assets', 'capturas')

const c = (rest) => `/c/${TENANT}/${rest}`
// Primeiro horário do dia à vista. No celular o Dia (DayPager) tem os dias vizinhos ao lado,
// escondidos com aria-hidden; os nomes da demo mudam com a data, por isso nada de nomes aqui.
const CARTAO_DO_DIA = '.agenda-pager-panel:not([aria-hidden="true"]) .agenda-card'

/**
 * nome: ficheiro (sem .png) · rota: caminho do painel · espera: texto que tem de
 * estar visível · css: elemento que também tem de estar visível · tocar: textos a
 * tocar por ordem antes da captura · tocarCss: elemento a tocar depois deles. Toda captura
 * espera que nenhum «Carregando…» esteja à vista.
 */
const CAPTURAS = [
  { nome: 'clinicas', rota: '/clinicas', espera: 'Escolha a clínica' },
  { nome: 'inicio', rota: c('inicio'), espera: 'Como vai a clínica' },
  // O navegador das capturas recusa avisos: a tela mostra o estado «bloqueados».
  { nome: 'avisos-bloqueados', rota: c('avisos'), espera: 'Avisos no celular' },
  { nome: 'conversas-lista', rota: c('conversas'), espera: 'Sem responsável' },
  { nome: 'conversa-sem-responsavel', rota: c('conversas'), espera: 'Sem responsável', tocar: ['Maria Conceição'] },
  { nome: 'conversa-com-voce', rota: c('conversas'), espera: 'Sem responsável', tocar: ['Sérgio Teixeira'] },
  { nome: 'agenda-dia', rota: c('agenda'), espera: 'Hoje', css: CARTAO_DO_DIA },
  { nome: 'agenda-semana', rota: c('agenda/semana'), espera: 'Semana' },
  { nome: 'agenda-agendar', rota: c('agenda/agendar'), espera: 'Para quem é?' },
  { nome: 'agenda-compromisso', rota: c('agenda'), espera: 'Hoje', css: CARTAO_DO_DIA, tocarCss: CARTAO_DO_DIA },
  { nome: 'acompanhar', rota: c('acompanhamento'), espera: 'Em atendimento' },
  { nome: 'clientes', rota: c('clientes'), espera: 'Todas', tocar: ['Todas'], css: '.clientes-filter-btn' },
  { nome: 'clinica', rota: c('clinica'), espera: 'Quando atende' },
  { nome: 'clinica-horario', rota: c('clinica/horarios'), espera: 'Quando a clínica atende' },
  { nome: 'clinica-profissionais', rota: c('clinica/recursos'), espera: 'profissionais ativas' },
  { nome: 'clinica-salas', rota: c('clinica/recursos/salas'), espera: 'Salas e equipamentos' },
  { nome: 'clinica-servicos', rota: c('clinica/servicos'), espera: 'serviços ativos' },
  { nome: 'clinica-equipe', rota: c('clinica/equipe'), espera: 'Quem entra no painel' },
  { nome: 'clinica-assistente', rota: c('clinica/assistente'), espera: 'Atendimento automático' },
  { nome: 'clinica-conferir', rota: c('clinica/conferir'), espera: 'Quem faz' },
]

const filtro = process.argv[2]
const lista = filtro ? CAPTURAS.filter((x) => x.nome.includes(filtro)) : CAPTURAS
mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch(
  process.env.CAPTURAS_CHROMIUM ? { executablePath: process.env.CAPTURAS_CHROMIUM } : {},
)
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  locale: 'pt-BR',
  timezoneId: 'America/Sao_Paulo',
  reducedMotion: 'reduce',
})
await ctx.addInitScript(
  /* global window -- corre no navegador */
  ([tenant, user]) => {
    sessionStorage.setItem('tredane.synthUserId', user)
    // /clinicas só mostra a lista sem clínica ativa; nas outras rotas, a demo.
    if (window.location.pathname === '/clinicas') sessionStorage.removeItem('tredane.activeTenantId')
    else sessionStorage.setItem('tredane.activeTenantId', tenant)
  },
  [TENANT, OWNER],
)
const page = await ctx.newPage()
let falhas = 0
for (const cap of lista) {
  try {
    await page.goto(BASE + cap.rota, { waitUntil: 'load' })
    await page.getByText(cap.espera, { exact: false }).first().waitFor({ state: 'visible', timeout: 30000 })
    if (cap.css) await page.locator(cap.css).first().waitFor({ state: 'visible', timeout: 30000 })
    for (const alvo of cap.tocar ?? []) {
      await page.getByText(alvo, { exact: false }).first().click()
    }
    if (cap.tocarCss) await page.locator(cap.tocarCss).first().click()
    // Nenhuma captura com «Carregando…» à vista. Só conta o que se vê dentro do ecrã: o Dia
    // do celular (DayPager, DEC-316) prepara os dias vizinhos escondidos.
    await page.waitForFunction(
      /* global document, NodeFilter -- corre no navegador */
      () => {
        const W = window.innerWidth
        const H = window.innerHeight
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent.includes('Carregando')) continue
          const el = n.parentElement
          // Dias vizinhos escondidos e texto só para leitor de ecrã não se veem.
          if (!el || el.closest('[aria-hidden="true"], .panel-sr-only')) continue
          const r = el.getBoundingClientRect()
          if (r.width > 0 && r.height > 0 && r.right > 0 && r.left < W && r.bottom > 0 && r.top < H) return false
        }
        return true
      },
      null,
      { timeout: 30000 },
    )
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(OUT, `${cap.nome}.png`) })
    console.log('ok   ', cap.nome)
  } catch (err) {
    falhas++
    console.log('falha', cap.nome, String(err.message).split('\n')[0])
  }
}
await browser.close()
process.exit(falhas ? 1 : 0)
