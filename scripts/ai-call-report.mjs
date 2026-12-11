#!/usr/bin/env node
/**
 * Agrega eventos `ai.call` (ADR-0021 §4.4, DEC-271 (4)): uso e custo do modelo por papel,
 * por modelo e por clínica, a partir de NDJSON (export de Workers Observability).
 * Só lê; não chama rede nem o modelo. O texto da conversa nunca está nos eventos.
 *
 * Uso:
 *   npm run report:ai-call -- eventos.ndjson
 *   cat eventos.ndjson | npm run report:ai-call -- -
 *
 * «Turnos» = mensagens distintas (`messageId`) com pelo menos uma chamada.
 * Custo e latência por turno são a medida do ADR-0021, não o custo por token.
 */
import { createReadStream } from 'node:fs'
import { stdin, argv } from 'node:process'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

function quantile(sorted, q) {
  if (sorted.length === 0) return null
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))
  return sorted[i]
}

function emptyBucket() {
  return {
    calls: 0,
    ok: 0,
    failures: {},
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
    /** Chamadas ok sem custo (modelo fora do registo ou sem tokens). */
    uncosted: 0,
    latencies: [],
    turns: new Set(),
  }
}

function add(bucket, row) {
  bucket.calls += 1
  if (row.ok) bucket.ok += 1
  else bucket.failures[row.code ?? 'desconhecido'] = (bucket.failures[row.code ?? 'desconhecido'] ?? 0) + 1
  bucket.inputTokens += row.inputTokens ?? 0
  bucket.outputTokens += row.outputTokens ?? 0
  bucket.cacheReadTokens += row.cacheReadTokens ?? 0
  bucket.cacheWriteTokens += row.cacheWriteTokens ?? 0
  if (typeof row.costUsd === 'number') bucket.costUsd += row.costUsd
  else if (row.ok) bucket.uncosted += 1
  if (typeof row.latencyMs === 'number') bucket.latencies.push(row.latencyMs)
  if (row.messageId) bucket.turns.add(row.messageId)
}

function finish(bucket) {
  const sorted = [...bucket.latencies].sort((a, b) => a - b)
  const turns = bucket.turns.size
  return {
    calls: bucket.calls,
    ok: bucket.ok,
    failures: bucket.failures,
    inputTokens: bucket.inputTokens,
    outputTokens: bucket.outputTokens,
    cacheReadTokens: bucket.cacheReadTokens,
    cacheWriteTokens: bucket.cacheWriteTokens,
    costUsd: bucket.costUsd,
    uncosted: bucket.uncosted,
    latencyP50Ms: quantile(sorted, 0.5),
    latencyP95Ms: quantile(sorted, 0.95),
    turns,
    costPerThousandTurnsUsd: turns ? (1000 * bucket.costUsd) / turns : null,
  }
}

/** Resumo de linhas já lidas (objetos). Ignora tudo o que não é `ai.call`. */
export function summarizeAiCalls(rows) {
  const total = emptyBucket()
  const byRole = new Map()
  const byModel = new Map()
  const byTenant = new Map()
  const byMode = new Map()
  for (const row of rows) {
    if (!row || row.event !== 'ai.call') continue
    add(total, row)
    for (const [map, key] of [
      [byRole, row.role ?? 'desconhecido'],
      [byModel, row.model ?? 'desconhecido'],
      [byTenant, row.tenantId ?? 'sem_clinica'],
      [byMode, row.mode ?? 'desconhecido'],
    ]) {
      if (!map.has(key)) map.set(key, emptyBucket())
      add(map.get(key), row)
    }
  }
  const out = (map) =>
    Object.fromEntries([...map.entries()].sort((a, b) => b[1].costUsd - a[1].costUsd).map(([k, v]) => [k, finish(v)]))
  return {
    total: finish(total),
    byRole: out(byRole),
    byModel: out(byModel),
    byTenant: out(byTenant),
    byMode: out(byMode),
  }
}

const usd = (v) => (v == null ? '—' : `US$ ${v.toFixed(4)}`)
const ms = (v) => (v == null ? '—' : `${Math.round(v)} ms`)
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '—')

function line(name, s) {
  const fails = Object.entries(s.failures)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ')
  return (
    `    ${name}: ${s.calls} chamadas, ok ${pct(s.ok, s.calls)}` +
    `, ${usd(s.costUsd)}` +
    `, ${s.turns} turnos (${usd(s.costPerThousandTurnsUsd)} por mil)` +
    `, p50 ${ms(s.latencyP50Ms)}, p95 ${ms(s.latencyP95Ms)}` +
    `, tokens in=${s.inputTokens} out=${s.outputTokens} cache lida=${s.cacheReadTokens} escrita=${s.cacheWriteTokens}` +
    (fails ? `, falhas ${fails}` : '') +
    (s.uncosted ? `, ${s.uncosted} sem custo` : '')
  )
}

export function formatAiCallReport(summary) {
  const section = (title, obj) => [`  ${title}:`, ...Object.entries(obj).map(([k, v]) => line(k, v))]
  return [
    `ai.call: ${summary.total.calls} chamadas · ${usd(summary.total.costUsd)} · ${summary.total.turns} turnos`,
    ...section('por papel', summary.byRole),
    ...section('por modelo', summary.byModel),
    ...section('por clínica', summary.byTenant),
    ...section('por modo', summary.byMode),
    '',
    'Custo pelo registo de modelos (src/ai/models.ts) na hora da chamada; modo synthetic não',
    'passa pelo gateway e não emite ai.call.',
  ].join('\n')
}

async function main() {
  const path = argv[2]
  if (!path) {
    console.error('Uso: node scripts/ai-call-report.mjs <ficheiro.ndjson|->')
    process.exit(2)
  }
  const input = path === '-' ? stdin : createReadStream(path, { encoding: 'utf8' })
  const rl = createInterface({ input, crlfDelay: Infinity })
  const rows = []
  for await (const raw of rl) {
    const t = raw.trim()
    if (!t) continue
    try {
      const row = JSON.parse(t)
      if (row?.event === 'ai.call') rows.push(row)
    } catch {
      // linha que não é JSON
    }
  }
  console.log(formatAiCallReport(summarizeAiCalls(rows)))
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  await main()
}
