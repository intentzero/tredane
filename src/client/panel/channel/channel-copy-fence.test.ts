/**
 * Cerca da cópia do painel (ADR-0024 F5, DEC-335 (5)): o painel diz o nome do canal que o
 * adaptador manda (`useChannelName`), não escreve «WhatsApp» num texto que a equipe lê.
 *
 * Lê com o analisador do TypeScript os textos de `src/client/panel/` (aspas, modelos e texto de
 * JSX; sem comentários nem identificadores) e conta «WhatsApp» por ficheiro. Só os ficheiros da
 * ligação ao provedor podem tê-lo (ADR-0024 §3.6: a tela de configuração, o estado da ligação,
 * os erros da Meta e o passo «Conectar» chamam-se pelo nome do provedor), com o número exato de
 * hoje. Um texto novo de mensagem com «WhatsApp» falha; um a menos também, até a lista descer.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const panelDir = resolve(__dirname, '..')

/** Pasta da tela de configuração do canal (ADR-0024 §3.6): fica de fora. */
const CONFIG_DIR = `screens${sep}clinic${sep}whatsapp${sep}`

/** Ficheiros da ligação ao provedor e quantos textos com «WhatsApp» cada um tem. */
const CONNECTION_COPY: Readonly<Record<string, number>> = {
  // O valor de reserva do nome (fora da clínica aberta ou servidor antigo).
  'channel/channelName.ts': 1,
  // Ligação ainda não feita e erros da Meta ao ligar ou reconectar.
  'copy/errors.ts': 9,
  // Título e etiqueta da tela de configuração.
  'screens/clinic/ClinicArea.tsx': 2,
  'screens/clinic/ClinicContext.tsx': 1,
  // Passo «5 · WhatsApp», «Falta conectar o WhatsApp», «Agenda e WhatsApp configurados» e o atalho.
  'screens/clinic/ClinicHub.tsx': 8,
  'screens/clinic/setupSteps.ts': 2,
  'shell/searchScreens.ts': 1,
  // A ligação entra na lista do que fica, no que copiar e no que apagar em staging.
  'screens/clinic/CatalogTransferCard.tsx': 1,
  'screens/clinic/StagingClearAppointmentsCard.tsx': 2,
  'screens/clinic/StagingResetCard.tsx': 3,
  // «Falta conectar o WhatsApp» e «WhatsApp conectado».
  'screens/inicio/InicioScreen.tsx': 1,
  'screens/inbox/InboxEmptyStart.tsx': 2,
}

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

/** Textos que a equipe pode ler: literais, partes de modelos e texto de JSX. */
function copyTexts(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind)
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      out.push(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

function countByFile(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const file of sourceFiles(panelDir)) {
    const rel = relative(panelDir, file)
    if (rel.startsWith(CONFIG_DIR)) continue
    const n = copyTexts(file).filter((t) => t.includes('WhatsApp')).length
    if (n > 0) counts[rel.split(sep).join('/')] = n
  }
  return counts
}

describe('cerca da cópia do painel (ADR-0024 F5)', () => {
  it('«WhatsApp» só nos textos da ligação ao provedor; o resto usa o nome do canal', () => {
    expect(countByFile()).toEqual(CONNECTION_COPY)
  })

  it('lê texto de JSX e modelos, e ignora comentários', () => {
    const counts = countByFile()
    // InboxEmptyStart tem «WhatsApp conectado» num ternário em JSX: tem de contar.
    expect(counts['screens/inbox/InboxEmptyStart.tsx']).toBeGreaterThan(0)
    // api.ts só fala do WhatsApp em comentários.
    expect(counts['api.ts']).toBeUndefined()
  })
})
