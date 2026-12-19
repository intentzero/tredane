import { describeWeek, type WeekDraft } from './clinicHours'

const SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

/** A janela de horas do desenho: da primeira abertura ao último fecho, em horas cheias. */
export function previewRange(week: WeekDraft): { from: number; to: number } {
  const all = [1, 2, 3, 4, 5, 6, 7].flatMap((d) => week[d] ?? [])
  if (all.length === 0) return { from: 8 * 60, to: 18 * 60 }
  const from = Math.floor(Math.min(...all.map((w) => w.startMinute)) / 60) * 60
  const to = Math.ceil(Math.max(...all.map((w) => w.endMinute)) / 60) * 60
  return { from, to: Math.max(to, from + 60) }
}

/**
 * DEC-381 (7): a semana desenhada ao lado do passo «Horário», no desktop. Mostra o que as
 * escolhas dão (dias abertos, pausa) enquanto se escolhe; não se toca nela. O mesmo conteúdo
 * está em texto no resumo do passo, por isso para o leitor de tela é uma só imagem com essa
 * frase.
 */
export function WeekPreview({ week }: { week: WeekDraft }) {
  const { from, to } = previewRange(week)
  const span = to - from
  const open = [1, 2, 3, 4, 5, 6, 7].some((d) => (week[d] ?? []).length > 0)
  return (
    <aside className="week-preview">
      <p className="week-preview-title">Como fica a semana</p>
      <div
        className="week-preview-grid"
        role="img"
        aria-label={open ? describeWeek(week) : 'Nenhum dia aberto'}
      >
        {[1, 2, 3, 4, 5, 6, 7].map((d) => {
          const list = week[d] ?? []
          return (
            <div key={d} className="week-preview-day" data-open={list.length > 0 || undefined}>
              <span className="week-preview-name">{SHORT[d]}</span>
              <span className="week-preview-track">
                {list.map((w) => (
                  <span
                    key={w.startMinute}
                    className="week-preview-bar"
                    style={{
                      top: `${((w.startMinute - from) / span) * 100}%`,
                      height: `${((w.endMinute - w.startMinute) / span) * 100}%`,
                    }}
                  />
                ))}
              </span>
            </div>
          )
        })}
      </div>
      <p className="week-preview-range">
        {from / 60}h a {to / 60}h
      </p>
    </aside>
  )
}
