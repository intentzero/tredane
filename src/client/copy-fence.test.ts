/**
 * Cerca da língua dos textos (DEC-372 (4) e DEC-375, Paulo 18/12/2026; reforça `panel/copy.guard.test.tsx`).
 *
 * Classe: um texto que a pessoa lê sai da língua e do vocabulário do produto — forma de
 * Portugal num painel em português do Brasil («ficheiro», «registar», «A carregar…»), palavra
 * fora do glossário («Reagendar», «Compromisso», «agendamento» no texto da equipe; pela DEC-375
 * «contato», «paciente», «Sem responsável», «Comparências», «Acompanhamento», «Guardar»,
 * «Gravar» e «apagar» no texto da equipe), jargão
 * interno («thread», «owner», «handoff») ou concordância trocada («O cliente foi avisada»).
 * Camada: os literais de texto de `src/client`, espalhados pelas telas.
 *
 * O teste lê com o analisador do TypeScript só o que pode chegar à tela: texto de JSX, aspas e
 * partes de modelos. Comentários e identificadores ficam de fora. Uma aspa sem espaço, sem
 * maiúscula e sem acento (`'owner'`, `'compromisso'`, `'inbox-thread'`) é chave ou classe, não
 * texto. Uma palavra presa a `-` ou `_` também não conta (`thread-actions-title`).
 *
 * A linha de base (`copy-fence.baseline.json`) guarda o que ficou por corrigir noutros PRs e
 * só pode descer: número acima da base, ou ficheiro novo, falha; número abaixo falha até a base
 * descer com `COPY_FENCE_SHRINK=1 npx vitest run src/client/copy-fence.test.ts`.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { APPOINTMENT_CHANGE_REASON_LABELS, OPPORTUNITY_STAGE_LABELS } from '../clinic/constants'
import { CONTACT_SIGNAL_WAIVE_REASONS } from '../clinic/pix/signal-waive-reasons'

const clientDir = __dirname
const BASELINE_PATH = join(clientDir, 'copy-fence.baseline.json')

/** Fora da contagem: telas de prova e o login sintético, que as clínicas não veem. */
const SKIPPED = ['prova/', 'panel/auth/SyntheticLogin.tsx', 'panel/auth/session.ts']

/** Onde cada família vale: o Platform Admin é interno e só responde ao português do Brasil. */
type Scope = 'todos' | 'cliente-e-equipe' | 'equipe'
const SCOPE_DIRS: Record<Scope, string[]> = {
  todos: ['panel/', 'ui/', 'clientweb/', 'admin/'],
  'cliente-e-equipe': ['panel/', 'ui/', 'clientweb/'],
  equipe: ['panel/', 'ui/'],
}

type Rule = 'pt-PT' | 'glossario' | 'dec375' | 'jargao' | 'concordancia'

/** Letra antes ou depois, ou `-`/`_` colado: a palavra faz parte de outra coisa. */
const B = '(?<![\\p{L}\\-_])'
const E = '(?![\\p{L}\\-_])'
const w = (body: string, flags = 'iu') => new RegExp(`${B}(?:${body})${E}`, flags)

const RULES: ReadonlyArray<{ rule: Rule; scope: Scope; re: RegExp; label: string }> = [
  // Português de Portugal.
  { rule: 'pt-PT', scope: 'todos', re: w('ficheiros?'), label: '«ficheiro» (use «arquivo»)' },
  { rule: 'pt-PT', scope: 'todos', re: w('regist(?!r)\\p{L}*'), label: '«registar/registo» (use «registrar/registro»)' },
  { rule: 'pt-PT', scope: 'todos', re: w('gerir|gere-se|gerem'), label: '«gerir» (use «gerenciar»)' },
  { rule: 'pt-PT', scope: 'todos', re: w('sítios?'), label: '«sítio» (use «lugar» ou «site»)' },
  { rule: 'pt-PT', scope: 'todos', re: w('géneros?'), label: '«género» (use «gênero»)' },
  { rule: 'pt-PT', scope: 'todos', re: w('ecrãs?|telemóve(?:l|is)|utilizador(?:a|es|as)?'), label: '«ecrã/telemóvel/utilizador»' },
  { rule: 'pt-PT', scope: 'todos', re: w('descarregad[oa]s?|descarregar'), label: '«descarregar» (use «baixar»)' },
  { rule: 'pt-PT', scope: 'todos', re: w('desactiv\\p{L}*|activ[oa]s?|acç\\p{L}*|contact[oa]s?|equipa|connosco|objectiv\\p{L}*'), label: 'grafia de Portugal («activo», «contacto», «equipa»…)' },
  { rule: 'pt-PT', scope: 'todos', re: w('percentage(?:m|ns)'), label: '«percentagem» (use «porcentagem»)' },
  { rule: 'pt-PT', scope: 'todos', re: w('\\p{L}+ámos'), label: 'pretérito «-ámos» (use «-amos»)' },
  {
    rule: 'pt-PT',
    scope: 'todos',
    re: /(?:^\s*A (?!seguir(?!\p{L}))\p{L}+(?:ar|er|ir)(?:\s*:|(?!\p{L}).*(?:…|\.\.\.)\s*$)|(?<!\p{L})(?:está|estão|estava|continua|continuam|fica|ficam) a \p{L}+(?:ar|er|ir)(?!\p{L}))/iu,
    label: '«A carregar…», «está a fazer» (use o gerúndio: «Carregando…»)',
  },
  // Glossário (DEC-372 (4)).
  { rule: 'glossario', scope: 'cliente-e-equipe', re: w('reagend\\p{L}*'), label: '«Reagendar» (use «Remarcar»)' },
  { rule: 'glossario', scope: 'equipe', re: w('compromissos?'), label: '«Compromisso» (use «marcação»)' },
  { rule: 'glossario', scope: 'equipe', re: w('agendamentos?'), label: '«agendamento» no texto da equipe (use «marcação»)' },
  // Glossário do painel (DEC-375, Paulo 18/12/2026): só no texto da equipe; a página da cliente
  // e o canal não mudam, e o Platform Admin fica fora.
  { rule: 'dec375', scope: 'equipe', re: w('contatos?|pacientes?'), label: '«contato», «paciente» (use «cliente»)' },
  { rule: 'dec375', scope: 'equipe', re: w('sem respons\u00e1vel'), label: '«Sem responsável» (use «Sem ninguém a atender»)' },
  { rule: 'dec375', scope: 'equipe', re: w('comparecimentos?|comparências?|vez(?:es)? veio'), label: '«Comparecimentos», «Comparências», «vezes veio» (use «Presenças»)' },
  { rule: 'dec375', scope: 'equipe', re: w('acompanhamentos?'), label: '«Acompanhamento» (use «Acompanhar»)' },
  { rule: 'dec375', scope: 'equipe', re: w('guard(?:ar|ad[oa]s?|ando|e|em|ou|amos|a|am)'), label: '«Guardar» (use «Salvar»)' },
  { rule: 'dec375', scope: 'equipe', re: w('grav(?:ar|ad[oa]s?|ando|e|em|ou|amos|a|am)'), label: '«Gravar» (use «Salvar»)' },
  { rule: 'dec375', scope: 'equipe', re: w('apag(?:ar|ad[oa]s?|ando|ue|uem|ou|amos|a|am)'), label: '«apagar» (use «Excluir» ou «Remover»)' },
  // Jargão interno.
  { rule: 'jargao', scope: 'cliente-e-equipe', re: w('thread|threads|owner|owners|handoff'), label: '«thread», «owner», «handoff»' },
  { rule: 'jargao', scope: 'cliente-e-equipe', re: /Contato da conversa|Ciclo n\.?\s*º/u, label: '«Contato da conversa», «Ciclo n.º»' },
  { rule: 'jargao', scope: 'cliente-e-equipe', re: w('vinculad[oa]s?'), label: '«vinculado»' },
  // Concordância: artigo de um género e particípio do outro na mesma oração.
  {
    rule: 'concordancia',
    scope: 'todos',
    re: /(?<!\p{L})(?:o|do|ao|pelo|um) (?:cliente|contato|paciente) (?:já )?(?:foi|está|fica|ficou|será|seja) \p{L}+[ai]das?(?!\p{L})|(?<!\p{L})(?:a|da|à|pela|uma) (?:cliente|contato|paciente) (?:já )?(?:foi|está|fica|ficou|será|seja) \p{L}+[ai]dos?(?!\p{L})/iu,
    label: 'concordância trocada («O cliente foi avisada»)',
  },
]

type Hit = { rule: Rule; line: number; text: string; label: string }
type Counts = Record<string, Partial<Record<Rule, number>>>

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p))
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(p)
  }
  return out
}

/** Uma aspa é texto se tem espaço entre letras, maiúscula ou acento; JSX é sempre texto. */
export function isCopy(text: string, jsx: boolean): boolean {
  if (jsx) return /\p{L}/u.test(text)
  return /\p{L}\s+\p{L}/u.test(text) || /\p{Lu}/u.test(text) || /[^\p{ASCII}]/u.test(text)
}

export function copyHits(text: string, rel: string): Array<{ rule: Rule; label: string }> {
  const out: Array<{ rule: Rule; label: string }> = []
  for (const r of RULES) {
    if (!SCOPE_DIRS[r.scope].some((d) => rel.startsWith(d))) continue
    // Uma vez por regra em cada texto: «registado… registámos» é um texto a corrigir.
    if (r.re.test(text) && !out.some((h) => h.rule === r.rule)) out.push({ rule: r.rule, label: r.label })
  }
  return out
}

function scan(file: string, rel: string): Hit[] {
  const src = readFileSync(file, 'utf8')
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind)
  const hits: Hit[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return
    const jsx = ts.isJsxText(node)
    if (
      jsx ||
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const text = (node as ts.LiteralLikeNode).text
      if (isCopy(text, jsx)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        const shown = text.trim().replace(/\s+/g, ' ')
        for (const h of copyHits(text, rel)) {
          hits.push({ ...h, line, text: shown.length > 80 ? `${shown.slice(0, 77)}…` : shown })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

function scanAll(): { counts: Counts; hits: Record<string, Hit[]> } {
  const counts: Counts = {}
  const hits: Record<string, Hit[]> = {}
  for (const file of sourceFiles(clientDir)) {
    const rel = relative(clientDir, file).split(sep).join('/')
    if (SKIPPED.some((s) => rel.startsWith(s))) continue
    const found = scan(file, rel)
    if (found.length === 0) continue
    hits[rel] = found
    const byRule: Partial<Record<Rule, number>> = {}
    for (const h of found) byRule[h.rule] = (byRule[h.rule] ?? 0) + 1
    counts[rel] = byRule
  }
  return { counts, hits }
}

function sorted(counts: Counts): Counts {
  const out: Counts = {}
  for (const file of Object.keys(counts).sort()) {
    const rules: Partial<Record<Rule, number>> = {}
    for (const rule of (Object.keys(counts[file]!) as Rule[]).sort()) {
      if ((counts[file]![rule] ?? 0) > 0) rules[rule] = counts[file]![rule]
    }
    if (Object.keys(rules).length > 0) out[file] = rules
  }
  return out
}

/** Desce a base onde o código já desceu; nunca sobe. */
function shrink(baseline: Counts, actual: Counts): Counts {
  const out: Counts = {}
  for (const [file, byRule] of Object.entries(baseline)) {
    const rules: Partial<Record<Rule, number>> = {}
    for (const [rule, allowed] of Object.entries(byRule) as Array<[Rule, number]>) {
      rules[rule] = Math.min(allowed, actual[file]?.[rule] ?? 0)
    }
    out[file] = rules
  }
  return sorted(out)
}

describe('cerca da língua dos textos (DEC-372)', () => {
  const { counts, hits } = scanAll()
  let baseline: Counts = existsSync(BASELINE_PATH)
    ? (JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Counts)
    : {}
  if (process.env.COPY_FENCE_SHRINK === '1') {
    baseline = shrink(baseline, counts)
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`)
  }

  it('nenhum texto de src/client passa da linha de base', () => {
    const over: string[] = []
    for (const [file, byRule] of Object.entries(counts)) {
      for (const [rule, n] of Object.entries(byRule) as Array<[Rule, number]>) {
        const allowed = baseline[file]?.[rule] ?? 0
        if (n <= allowed) continue
        const where = hits[file]!
          .filter((h) => h.rule === rule)
          .map((h) => `    ${file}:${h.line}  ${h.label}: ${h.text}`)
          .join('\n')
        over.push(`${file} — ${rule}: ${n}, a base permite ${allowed}\n${where}`)
      }
    }
    expect(
      over.join('\n\n'),
      'Texto fora do português do Brasil, do glossário (DEC-372) ou com jargão interno. '
        + 'Reescreva o texto; não suba a linha de base.',
    ).toBe('')
  })

  // Rótulos que o servidor manda ao painel e que a equipe lê tal como vêm (etapa, motivo de
  // cancelar ou remarcar, motivo de dispensar o sinal): o mesmo glossário, sem linha de base.
  it('os rótulos do servidor que o painel mostra seguem o mesmo glossário (DEC-375)', () => {
    const labels = [
      ...Object.values(OPPORTUNITY_STAGE_LABELS),
      ...Object.values(APPOINTMENT_CHANGE_REASON_LABELS),
      ...CONTACT_SIGNAL_WAIVE_REASONS,
    ]
    const bad = labels.filter((t) => copyHits(t, 'panel/').length > 0)
    expect(bad).toEqual([])
  })

  it('a linha de base desce quando o código desce', () => {
    const stale: string[] = []
    for (const [file, byRule] of Object.entries(baseline)) {
      for (const [rule, allowed] of Object.entries(byRule) as Array<[Rule, number]>) {
        const n = counts[file]?.[rule] ?? 0
        if (n < allowed) stale.push(`${file} — ${rule}: base ${allowed}, código ${n}`)
      }
    }
    expect(
      stale.join('\n'),
      'Desça a base com COPY_FENCE_SHRINK=1 npx vitest run src/client/copy-fence.test.ts',
    ).toBe('')
  })

  it('a linha de base está ordenada e sem zeros', () => {
    expect(JSON.stringify(baseline)).toBe(JSON.stringify(sorted(baseline)))
  })

  it('recusa as formas da classe e deixa chaves, classes e o português do Brasil', () => {
    const rules = (text: string, rel = 'panel/x.tsx', jsx = false) =>
      isCopy(text, jsx) ? copyHits(text, rel).map((h) => h.rule) : []
    // Textos que existiam antes desta cerca.
    expect(rules('Escolher ficheiro…')).toEqual(['pt-PT'])
    expect(rules('Este aparelho não estava registado. Já registámos; toque de novo.')).toEqual(['pt-PT'])
    expect(rules('Gerir no Contato', 'panel/x.tsx', true)).toEqual(['pt-PT', 'dec375'])
    expect(rules('Deixe a palavra num sítio só.')).toEqual(['pt-PT'])
    expect(rules('A carregar os serviços…', 'clientweb/x.tsx', true)).toEqual(['pt-PT'])
    expect(rules('Nenhum dado continua a ser apresentado.')).toEqual(['pt-PT'])
    expect(rules('Reagendar', 'panel/x.tsx', true)).toEqual(['glossario'])
    expect(rules('Abrir compromisso', 'panel/x.tsx', true)).toEqual(['glossario'])
    expect(rules('Confirmar agendamento')).toEqual(['glossario'])
    expect(rules('sem abrir a thread.', 'panel/x.tsx', true)).toEqual(['jargao'])
    expect(rules('Respostas e proteções são configuração da owner.')).toEqual(['jargao'])
    expect(rules('Ciclo n.º ', 'panel/x.tsx', true)).toEqual(['jargao'])
    expect(rules('Compromisso cancelado. O cliente foi avisada no canal.')).toEqual(['glossario', 'concordancia'])
    expect(rules('A cliente foi avisado.')).toEqual(['concordancia'])
    // O que fica: português do Brasil, chaves e classes.
    expect(rules('Escolher arquivo…')).toEqual([])
    expect(rules('Carregando os serviços…', 'clientweb/x.tsx', true)).toEqual([])
    // «A seguir: …» é locução do português do Brasil também, não a forma «A carregar…».
    expect(rules('A seguir: ', 'panel/x.tsx', true)).toEqual([])
    expect(rules('A mudar de clínica…')).toEqual(['pt-PT'])
    expect(rules('A corrigir')).toEqual([])
    expect(rules('A partir de amanhã.')).toEqual([])
    expect(rules('Abrir marcação · Remarcar')).toEqual([])
    expect(rules('Não foi possível registrar.')).toEqual([])
    expect(rules('O aviso foi enviado no canal.')).toEqual([])
    expect(rules('owner')).toEqual([])
    expect(rules('compromisso')).toEqual([])
    expect(rules('inbox-thread inbox-thread-skeleton')).toEqual([])
    expect(rules('Avisos ativos.')).toEqual([])
    // «agendamento» só é recusado no texto da equipe; a página da cliente fica fora dessa regra.
    expect(rules('Agendamento confirmado', 'clientweb/x.tsx')).toEqual([])
  })

  it('recusa as formas da DEC-375 no texto da equipe e deixa o resto', () => {
    const rules = (text: string, rel = 'panel/x.tsx', jsx = false) =>
      isCopy(text, jsx) ? copyHits(text, rel).map((h) => h.rule) : []
    // (1) «cliente»: saem «contato» e «paciente».
    expect(rules('Bloquear contato', 'panel/x.tsx', true)).toEqual(['dec375'])
    expect(rules('Os contatos aparecem aqui.')).toEqual(['dec375'])
    expect(rules('Mensagem que a paciente vai receber', 'panel/x.tsx', true)).toEqual(['dec375'])
    expect(rules('Pacientes de hoje', 'ui/x.tsx', true)).toEqual(['dec375'])
    // (2) «Quem atende»: sai «Sem responsável»; «Responsável» como papel fica.
    expect(rules('Sem responsável')).toEqual(['dec375'])
    expect(rules('está sem responsável')).toEqual(['dec375'])
    expect(rules('Responsável')).toEqual([])
    expect(rules('Só o responsável pode excluir clientes.')).toEqual([])
    expect(rules('Sem ninguém a atender')).toEqual([])
    // (3) Presenças e Faltas: saem «Comparências», «Comparecimentos», «vezes veio».
    expect(rules('Comparências por semana')).toEqual(['dec375'])
    expect(rules('Comparecimentos')).toEqual(['dec375'])
    expect(rules('vezes veio')).toEqual(['dec375'])
    expect(rules('vez veio', 'panel/x.tsx', true)).toEqual(['dec375'])
    expect(rules('Presenças por semana')).toEqual([])
    expect(rules('Chegou', 'panel/x.tsx', true)).toEqual([])
    expect(rules('Não veio', 'panel/x.tsx', true)).toEqual([])
    // (4) «Acompanhar»: sai «Acompanhamento».
    expect(rules('Voltar ao Acompanhamento')).toEqual(['dec375'])
    expect(rules('Carregando acompanhamento…')).toEqual(['dec375'])
    expect(rules('Ver no Acompanhar', 'panel/x.tsx', true)).toEqual([])
    expect(rules('Acompanhar')).toEqual([])
    // (5) «Salvar», «Excluir», «Remover»: saem «Guardar», «Gravar», «apagar».
    expect(rules('Guardar', 'panel/x.tsx', true)).toEqual(['dec375'])
    expect(rules('Guardando…')).toEqual(['dec375'])
    expect(rules('As regras ficam guardadas.')).toEqual(['dec375'])
    expect(rules('Gravar', 'panel/x.tsx', true)).toEqual(['dec375'])
    expect(rules('Importação gravada: 2 serviços.')).toEqual(['dec375'])
    expect(rules('Apagar serviço', 'panel/x.tsx', true)).toEqual(['dec375'])
    expect(rules('Apagando…')).toEqual(['dec375'])
    expect(rules('a foto é apagada.')).toEqual(['dec375'])
    expect(rules('Salvando…')).toEqual([])
    expect(rules('Salvar alterações')).toEqual([])
    expect(rules('Excluir serviço')).toEqual([])
    expect(rules('Remover da lista')).toEqual([])
    // Falsos positivos: outras palavras com o mesmo começo, chaves e classes.
    expect(rules('Guarda-chuva', 'panel/x.tsx', true)).toEqual([])
    expect(rules('Gravidez é cuidado.')).toEqual([])
    expect(rules('Gravação da chamada')).toEqual([])
    expect(rules('Apague', 'panel/x.tsx', true)).toEqual(['dec375'])
    expect(rules('contato')).toEqual([])
    expect(rules('novo_contato')).toEqual([])
    expect(rules('inbox-contato-card')).toEqual([])
    expect(rules('Contatar a clínica')).toEqual([])
    expect(rules('Acompanhante', 'panel/x.tsx', true)).toEqual([])
    // Fora do painel: a página da cliente e o Platform Admin não mudam (DEC-375 «Impacto»).
    expect(rules('Contato da clínica', 'clientweb/x.tsx', true)).toEqual([])
    expect(rules('Guardar', 'admin/x.tsx', true)).toEqual([])
  })
})
