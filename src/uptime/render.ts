/** Textos da página de estado e dos e-mails do vigia externo (DEC-355). */
import type { Notice, StatusSummary } from './monitor'

const TZ = 'America/Sao_Paulo'

export function formatTime(ms: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms))
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

const HEADLINE: Record<StatusSummary['state'], { text: string; color: string }> = {
  up: { text: 'Tudo funcionando', color: '#2E7D5B' },
  down: { text: 'Fora do ar', color: '#B3261E' },
  unknown: { text: 'Sem verificação recente', color: '#8A6D1F' },
}

export function renderStatusPage(s: StatusSummary): string {
  const head = HEADLINE[s.state]
  const pct = s.uptimePct == null ? '—' : `${s.uptimePct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
  const bars = s.buckets
    .map((b) => {
      const color = b.total === 0 ? '#E6DEF6' : b.failed === 0 ? '#2E7D5B' : b.failed === b.total ? '#B3261E' : '#C8902B'
      const label =
        b.total === 0
          ? `${formatTime(b.from)}: sem dados`
          : `${formatTime(b.from)}: ${b.total - b.failed} de ${b.total} verificações boas`
      return `<span class="bar" style="background:${color}" title="${escapeHtml(label)}"></span>`
    })
    .join('')
  const detail =
    s.state === 'down' && s.downSince != null
      ? `Sem resposta desde ${escapeHtml(formatTime(s.downSince))}.`
      : s.lastCheckAt != null
        ? `Última verificação: ${escapeHtml(formatTime(s.lastCheckAt))}.`
        : 'Ainda sem verificações.'
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<title>Estado do Tredane</title>
<style>
  body{margin:0;font-family:Roboto,system-ui,-apple-system,sans-serif;background:#F3EEFA;color:#1D1B20}
  main{max-width:640px;margin:0 auto;padding:40px 16px}
  h1{font-size:20px;font-weight:500;margin:0 0 24px}
  .card{background:#FBF9FE;border-radius:20px;padding:24px;box-shadow:0 1px 3px rgba(29,27,32,.12)}
  .state{display:flex;align-items:center;gap:12px;font-size:22px;font-weight:500}
  .dot{width:14px;height:14px;border-radius:50%}
  .muted{color:#5F5A66;font-size:14px;margin:8px 0 0}
  .bars{display:flex;gap:3px;margin:24px 0 8px}
  .bar{flex:1;height:32px;border-radius:4px}
  .scale{display:flex;justify-content:space-between;color:#5F5A66;font-size:12px}
  .pct{margin-top:16px;font-size:14px}
</style>
</head>
<body>
<main>
  <h1>Estado do Tredane</h1>
  <section class="card" aria-live="polite">
    <div class="state"><span class="dot" style="background:${head.color}"></span>${head.text}</div>
    <p class="muted">${detail}</p>
    <div class="bars" role="img" aria-label="Disponibilidade nas últimas 24 horas, por hora">${bars}</div>
    <div class="scale"><span>24 h atrás</span><span>agora</span></div>
    <p class="pct">Disponibilidade nas últimas 24 horas: <strong>${pct}</strong></p>
  </section>
</main>
</body>
</html>`
}

export function renderNoticeEmail(n: Exclude<Notice, null>, statusUrl: string): { subject: string; text: string; html: string } {
  if (n.kind === 'down') {
    const subject = 'Tredane — produção fora do ar'
    const text = [
      `O painel e a API de produção não respondem desde ${formatTime(n.since)} (horário de Brasília).`,
      '',
      `Três verificações seguidas de /api/health falharam. Estado: ${statusUrl}`,
      'Avisamos de novo quando voltar.',
    ].join('\n')
    return { subject, text, html: text.split('\n').map((l) => `<p>${escapeHtml(l)}</p>`).join('') }
  }
  const duration = n.downMinutes > 0 ? ` depois de cerca de ${n.downMinutes} min` : ''
  const subject = 'Tredane — produção voltou'
  const text = [`O painel e a API de produção voltaram a responder${duration}.`, '', `Estado: ${statusUrl}`].join('\n')
  return { subject, text, html: text.split('\n').map((l) => `<p>${escapeHtml(l)}</p>`).join('') }
}
