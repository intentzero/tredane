/**
 * Corpos mínimos de e-mail transaccional (Equipe / suporte).
 * Sem marketing. Token/link só no corpo — nunca em logs/audit.
 */
import {
  buildInviteUrl,
  buildSupportRequestUrl,
  buildSupportSessionUrl,
} from './simulated'
import type {
  SpendAlertEmailPayload,
  ErrorAlertEmailPayload,
  InvitationEmailPayload,
  SupportAccessRequestEmailPayload,
  SupportSessionStartedEmailPayload,
} from './types'

export type RenderedEmail = {
  subject: string
  text: string
  html: string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Evita injecção CRLF no Subject (nomes de clínica / motivos livres). */
export function sanitizeEmailSubjectPart(value: string): string {
  return value
    .split('')
    .map((ch) => (ch === '\r' || ch === '\n' || ch === '\0' ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
}

function htmlParagraphs(...lines: string[]): string {
  return lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')
}

export function renderInvitationEmail(payload: InvitationEmailPayload): RenderedEmail {
  const inviteUrl = buildInviteUrl(payload.appBaseUrl, payload.rawToken)
  const tenantName = sanitizeEmailSubjectPart(payload.tenantName) || 'clínica'
  const subject = `Convite Tredane — ${tenantName}`
  const text = [
    `Você foi convidada(o) para a clínica ${tenantName} no Tredane.`,
    '',
    'Abra o link abaixo para aceitar (válido por 7 dias):',
    inviteUrl,
    '',
    'Se não esperava este e-mail, ignore-o.',
  ].join('\n')
  const html = [
    htmlParagraphs(`Você foi convidada(o) para a clínica ${tenantName} no Tredane.`),
    `<p>Abra o link abaixo para aceitar (válido por 7 dias):</p>`,
    `<p><a href="${escapeHtml(inviteUrl)}">${escapeHtml(inviteUrl)}</a></p>`,
    htmlParagraphs('Se não esperava este e-mail, ignore-o.'),
  ].join('')
  return { subject, text, html }
}

export function renderSupportAccessRequestEmail(
  payload: SupportAccessRequestEmailPayload,
): RenderedEmail {
  const requestUrl = buildSupportRequestUrl(
    payload.appBaseUrl,
    payload.tenantId,
    payload.supportRequestId,
  )
  const tenantName = sanitizeEmailSubjectPart(payload.tenantName) || 'clínica'
  const reason = sanitizeEmailSubjectPart(payload.reason)
  const scope = sanitizeEmailSubjectPart(payload.scope)
  const subject = `Pedido de suporte — ${tenantName}`
  const text = [
    `Há um pedido de suporte para a clínica ${tenantName}.`,
    '',
    `Motivo: ${reason}`,
    `Âmbito: ${scope}`,
    '',
    'Abra o painel para rever:',
    requestUrl,
  ].join('\n')
  const html = [
    htmlParagraphs(
      `Há um pedido de suporte para a clínica ${tenantName}.`,
      `Motivo: ${reason}`,
      `Âmbito: ${scope}`,
    ),
    `<p>Abra o painel para rever:</p>`,
    `<p><a href="${escapeHtml(requestUrl)}">${escapeHtml(requestUrl)}</a></p>`,
  ].join('')
  return { subject, text, html }
}

export function renderSupportSessionStartedEmail(
  payload: SupportSessionStartedEmailPayload,
): RenderedEmail {
  const sessionUrl = buildSupportSessionUrl(
    payload.appBaseUrl,
    payload.tenantId,
    payload.supportSessionId,
  )
  const tenantName = sanitizeEmailSubjectPart(payload.tenantName) || 'clínica'
  const reason = sanitizeEmailSubjectPart(payload.reason)
  const scope = sanitizeEmailSubjectPart(payload.scope)
  const subject = `Suporte iniciado — ${tenantName}`
  const text = [
    `A sessão de suporte na clínica ${tenantName} foi iniciada.`,
    '',
    `Motivo: ${reason}`,
    `Âmbito: ${scope}`,
    '',
    'Estado no painel:',
    sessionUrl,
  ].join('\n')
  const html = [
    htmlParagraphs(
      `A sessão de suporte na clínica ${tenantName} foi iniciada.`,
      `Motivo: ${reason}`,
      `Âmbito: ${scope}`,
    ),
    `<p>Estado no painel:</p>`,
    `<p><a href="${escapeHtml(sessionUrl)}">${escapeHtml(sessionUrl)}</a></p>`,
  ].join('')
  return { subject, text, html }
}

const usd = (v: number) => `US$ ${v.toFixed(2).replace('.', ',')}`

/** DEC-285 (fase 2): aviso de gasto de IA ao superadmin. */
export function renderSpendAlertEmail(payload: SpendAlertEmailPayload): RenderedEmail {
  const base = payload.appBaseUrl.replace(/\/+$/, '')
  const who =
    payload.scope === 'platform'
      ? 'a plataforma'
      : `a clínica ${sanitizeEmailSubjectPart(payload.tenantName ?? '') || payload.tenantId}`
  const cloudflare = payload.source === 'cloudflare'
  const head = cloudflare
    ? 'Uso da Cloudflare acima do normal'
    : payload.cutApplied
      ? `Modelo desligado: ${who}`
      : payload.level === 'cut'
        ? `Teto de gasto de IA: ${who}`
        : `Gasto de IA acima do normal: ${who}`
  const subject = sanitizeEmailSubjectPart(`Tredane — ${head}`)
  const link =
    payload.scope === 'tenant' && payload.tenantId
      ? `${base}/admin/clinicas/${encodeURIComponent(payload.tenantId)}`
      : `${base}/admin/custos`
  const lines = [
    `${head}.`,
    '',
    ...payload.reasons.map((r) => `- ${r}`),
    ...(cloudflare ? [] : [`- Gasto de hoje: ${usd(payload.todayUsd)}`]),
    ...(payload.calls10m != null ? [`- Chamadas nos últimos 10 minutos: ${payload.calls10m}`] : []),
    ...(payload.unpricedModels.length
      ? [`- Sem preço na tabela (o valor acima fica por baixo): ${payload.unpricedModels.join(', ')}`]
      : []),
    '',
    cloudflare
      ? 'Estimativa pelos preços públicos, não é a fatura. Nada foi desligado: a Cloudflare não é cortada pelo código. Diagnóstico e limite de gasto da conta: runbook custos-emergencia.md, secções 2 e 3.'
      : payload.cutApplied
      ? 'O modelo desta clínica foi desligado pelo teto automático. As outras clínicas continuam. A cliente recebe as respostas do código e a frase de reserva. Religar é manual: PUT /api/platform/tenants/<id>/ai-switch com level «on», depois de ver a causa.'
      : 'Nada foi desligado. Para desligar: runbook custos-emergencia.md.',
    '',
    link,
  ]
  const text = lines.join('\n')
  const html = [
    htmlParagraphs(`${head}.`),
    `<ul>${lines
      .filter((l) => l.startsWith('- '))
      .map((l) => `<li>${escapeHtml(l.slice(2))}</li>`)
      .join('')}</ul>`,
    htmlParagraphs(lines[lines.length - 3] ?? ''),
    `<p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
  ].join('')
  return { subject, text, html }
}

/** DEC-355: aviso de erros do Worker de produção ao superadmin. */
export function renderErrorAlertEmail(payload: ErrorAlertEmailPayload): RenderedEmail {
  const service = sanitizeEmailSubjectPart(payload.service) || 'worker'
  if (payload.uptimeStalled) {
    const head = 'O vigia externo da produção (página de estado) parou'
    const lines = [
      `${head}.`,
      '',
      `- ${sanitizeEmailSubjectPart(payload.uptimeStalled.reason)}`,
      '',
      'Enquanto isto durar, uma queda da produção não gera aviso e a página de estado não a mostra. Veja o Worker tredane-uptime no painel da Cloudflare (gatilho de cron e logs ops.uptime). Este aviso repete no máximo de 6 em 6 horas.',
    ]
    return {
      subject: sanitizeEmailSubjectPart(`Tredane — ${head}`),
      text: lines.join('\n'),
      html: [
        htmlParagraphs(`${head}.`),
        `<ul>${lines
          .filter((l) => l.startsWith('- '))
          .map((l) => `<li>${escapeHtml(l.slice(2))}</li>`)
          .join('')}</ul>`,
        htmlParagraphs(lines[lines.length - 1] ?? ''),
      ].join(''),
    }
  }
  if (payload.cronStalled) {
    const head = `O cron de saúde de ${service} parou`
    const lines = [
      `${head}.`,
      '',
      `- Sem leitura de saúde das clínicas há ${payload.cronStalled.minutes} minutos (o normal é no máximo 10)`,
      '',
      'Com o cron parado, os vigias de custo e de erros também não correm. Veja o Workers Logs (ops.health.refresh) e os gatilhos do Worker no painel da Cloudflare. Este aviso repete no máximo de 6 em 6 horas.',
    ]
    return {
      subject: sanitizeEmailSubjectPart(`Tredane — ${head}`),
      text: lines.join('\n'),
      html: [
        htmlParagraphs(`${head}.`),
        `<ul>${lines
          .filter((l) => l.startsWith('- '))
          .map((l) => `<li>${escapeHtml(l.slice(2))}</li>`)
          .join('')}</ul>`,
        htmlParagraphs(lines[lines.length - 1] ?? ''),
      ].join(''),
    }
  }
  if (payload.watchFailure) {
    const head = `O vigia de erros de ${service} falhou`
    const lines = [
      `${head}.`,
      '',
      `- ${payload.watchFailure.failedRuns} corridas seguidas sem conseguir ler os erros`,
      `- ${sanitizeEmailSubjectPart(payload.watchFailure.error)}`,
      '',
      'Enquanto isto durar, erros do Worker não geram aviso. Confira o segredo CF_OBSERVABILITY_TOKEN e o log ops.error_watch. Este aviso repete no máximo de 6 em 6 horas.',
    ]
    return {
      subject: sanitizeEmailSubjectPart(`Tredane — ${head}`),
      text: lines.join('\n'),
      html: [
        htmlParagraphs(`${head}.`),
        `<ul>${lines
          .filter((l) => l.startsWith('- '))
          .map((l) => `<li>${escapeHtml(l.slice(2))}</li>`)
          .join('')}</ul>`,
        htmlParagraphs(lines[lines.length - 1] ?? ''),
      ].join(''),
    }
  }
  const head = payload.migration
    ? `Erro de esquema ou migração em ${service}`
    : `Erros em ${service}`
  const subject = sanitizeEmailSubjectPart(`Tredane — ${head}`)
  const lines = [
    `${head}.`,
    '',
    `- ${payload.total} erro(s) nos últimos ${payload.windowMinutes} minutos`,
    ...payload.top.map((t) => `- ${t.count}× ${sanitizeEmailSubjectPart(t.message)}`),
    '',
    payload.migration
      ? 'Um Clinic DO que falha a migração recusa os pedidos da clínica. Veja o Workers Logs (filtro $metadata.error) e o clinic_schema_state da clínica afetada antes de mais um deploy.'
      : 'Veja o Workers Logs do Worker (filtro $metadata.error). Este aviso repete no máximo uma vez por hora para o mesmo erro.',
  ]
  const text = lines.join('\n')
  const html = [
    htmlParagraphs(`${head}.`),
    `<ul>${lines
      .filter((l) => l.startsWith('- '))
      .map((l) => `<li>${escapeHtml(l.slice(2))}</li>`)
      .join('')}</ul>`,
    htmlParagraphs(lines[lines.length - 1] ?? ''),
  ].join('')
  return { subject, text, html }
}
