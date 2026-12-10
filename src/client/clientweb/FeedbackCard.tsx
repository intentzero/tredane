/**
 * DEC-252 (C-26, C-27): «Foi fácil marcar?» no fim de marcar, remarcar ou cancelar.
 * Só aparece se a clínica disser que sim (ligada, sem pedido para parar, uma vez a cada 30 dias).
 * A resposta só é registada: não muda a marcação nem a conversa.
 */
import { useEffect, useId, useState } from 'react'
import { offerFeedback, sendFeedback, type FeedbackChoice, type FeedbackPurpose } from './api'

const VERB: Record<FeedbackPurpose, string> = { book: 'marcar', reschedule: 'remarcar', cancel: 'cancelar' }
const CHOICES: Array<{ value: FeedbackChoice; label: string }> = [
  { value: 'easy', label: 'Fácil' },
  { value: 'medium', label: 'Mais ou menos' },
  { value: 'hard', label: 'Difícil' },
]
const COMMENT_MAX = 500

export function FeedbackCard({
  purpose,
  appointmentId,
  serviceId,
}: {
  purpose: FeedbackPurpose
  appointmentId?: string | null
  serviceId?: string | null
}) {
  const [feedbackId, setFeedbackId] = useState<string | null>(null)
  const [choice, setChoice] = useState<FeedbackChoice | null>(null)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState(false)
  const titleId = useId()
  const commentId = useId()

  useEffect(() => {
    let alive = true
    void offerFeedback({ purpose, appointmentId, serviceId }).then((r) => {
      if (alive && r) setFeedbackId(r.feedbackId)
    })
    return () => {
      alive = false
    }
    // A pergunta é pedida uma vez por ecrã de resultado.
  }, [])

  if (!feedbackId) return null
  if (done) {
    return (
      <p className="cw-feedback-thanks" role="status">
        Obrigado pela resposta.
      </p>
    )
  }

  async function pick(value: FeedbackChoice) {
    if (!feedbackId || sending) return
    setChoice(value)
    // A escolha conta logo; «Fácil» fecha o cartão.
    const res = await sendFeedback({ feedbackId, choice: value })
    if (value === 'easy' && res === 'saved') setDone(true)
  }

  async function submit() {
    if (!feedbackId || !choice || sending) return
    const text = comment.trim()
    setSending(true)
    const res = await sendFeedback({ feedbackId, choice, comment: text || null })
    setSending(false)
    if (res === 'saved') setDone(true)
  }

  const askComment = choice === 'medium' || choice === 'hard'
  return (
    <section className="cw-feedback" aria-labelledby={titleId}>
      <h2 id={titleId} className="cw-feedback-title">
        Foi fácil {VERB[purpose]}?
      </h2>
      <div role="group" aria-labelledby={titleId} className="cw-feedback-choices">
        {CHOICES.map((c) => (
          <button
            key={c.value}
            type="button"
            className={`cw-feedback-choice${choice === c.value ? ' is-on' : ''}`}
            aria-pressed={choice === c.value}
            disabled={sending}
            onClick={() => void pick(c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>
      {askComment && (
        <>
          <label htmlFor={commentId} className="cw-feedback-label">
            Quer contar o que foi difícil? (opcional)
          </label>
          <textarea
            id={commentId}
            className="cw-feedback-text"
            rows={3}
            maxLength={COMMENT_MAX}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <span className="cw-feedback-help">
            A clínica e o Tredane leem para melhorar a agenda. Não precisa pôr nome nem telefone.
          </span>
          <button type="button" className="cw-btn cw-btn-primary" disabled={sending} onClick={() => void submit()}>
            Enviar
          </button>
        </>
      )}
    </section>
  )
}
