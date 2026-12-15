import type { BonecoGesto } from '../../../ui/Boneco'

/**
 * DEC-333: o boneco nos dias sem nenhum horário (Dia no celular e Semana).
 *
 * Pose e lugar vêm da data, nunca de `Math.random`: o mesmo dia mostra sempre o mesmo boneco
 * (não salta a cada render, nem ao voltar ao dia), e dias diferentes variam. Só gestos calmos;
 * «festejar» fica para a fila vazia do Início (DEC-318).
 */
export const EMPTY_DAY_GESTOS = ['descansar', 'olhar', 'acenar', 'esperar'] as const satisfies readonly BonecoGesto[]

/** Segunda linha leve, por pose, por baixo de «Nenhum horário neste dia.». */
const LINES: Record<(typeof EMPTY_DAY_GESTOS)[number], string> = {
  descansar: 'Dia tranquilo por aqui.',
  olhar: 'Quando alguém marcar, aparece aqui.',
  acenar: 'Pode mandar o link da agenda pela conversa.',
  esperar: 'Livre de ponta a ponta.',
}

export interface EmptyDayMotif {
  gesto: (typeof EMPTY_DAY_GESTOS)[number]
  line: string
  /** Posição na horizontal, de 0 a 1, da margem esquerda à direita do espaço livre. */
  x: number
  /** Posição na vertical, de 0 a 1, do topo ao fundo do espaço livre. */
  y: number
  /** Olha para a esquerda em vez da direita. */
  mirrored: boolean
}

/** FNV-1a de 32 bits com mistura final: estável entre aparelhos e versões do motor. */
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  // Mistura final (fmix32 do MurmurHash3): sem ela, datas seguidas (que só mudam no último
  // algarismo) davam quase a mesma pose e altura, e os bonecos de uma semana ficavam em fila.
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/** Pose e lugar do boneco num dia civil `AAAA-MM-DD`. */
export function emptyDayMotif(day: string): EmptyDayMotif {
  const h = hash(day)
  const gesto = EMPTY_DAY_GESTOS[h % EMPTY_DAY_GESTOS.length]!
  return {
    gesto,
    line: LINES[gesto],
    x: ((h >>> 4) % 1001) / 1000,
    y: ((h >>> 14) % 1001) / 1000,
    mirrored: ((h >>> 26) & 1) === 1,
  }
}

/**
 * Topo do boneco na coluna de um dia da Semana, em px: dentro do corpo da grade e fora de «agora»
 * (a linha nunca o atravessa). `nowTop` é a posição da linha, ou `null` sem ela à vista. Em hoje
 * (`today`) o boneco fica só no que ainda vem, por baixo da linha: o que já passou é cinza.
 */
export function weekMotifTop(
  day: string,
  bodyHeight: number,
  size: number,
  nowTop: number | null,
  today = false,
): number | null {
  const from = today && nowTop != null ? nowTop + 12 : 4
  const room = bodyHeight - 4 - size - from
  if (room < 0) return null
  let top = from + emptyDayMotif(day).y * room
  if (nowTop != null && top < nowTop + 12 && top + size > nowTop - 12) {
    // Passa para o lado com mais espaço, a 12 px da linha.
    top = nowTop - 12 - size >= 4 ? nowTop - 12 - size : nowTop + 12
    if (top + size > bodyHeight - 4) return null
  }
  return Math.round(top)
}
