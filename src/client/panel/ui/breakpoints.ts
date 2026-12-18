/**
 * Larguras do painel com nome (DEC-372 (3), quadro 5; escala da DEC-272).
 *
 * O código lê a largura só por aqui (`useMediaQuery(MEDIA.desktop)`); o CSS usa os mesmos
 * números nas `@media` (`ui/finish.test.ts` recusa outros). `breakpoints.test.ts` recusa
 * uma consulta de largura escrita à mão fora deste módulo.
 *
 * | Faixa        | Consulta          | Composição                                                            |
 * |--------------|-------------------|-----------------------------------------------------------------------|
 * | < 768        | `MEDIA.phone`     | Celular: barra de baixo, uma coluna, detalhe em folha de baixo.        |
 * | 768 a 1023   | (tablet)          | Tablet: menu lateral estreito, detalhe em folha ou tela cheia.         |
 * | ≥ 1024       | `MEDIA.wide`      | Tablet deitado: Conversas em lista · conversa, «Quem é» junto do       |
 * |              |                   | avatar, atalhos de uma tecla (DEC-343), Agendar em painel ao lado da   |
 * |              |                   | agenda (DEC-320). Só estas quatro composições mudam aqui.              |
 * | ≥ 1280       | `MEDIA.desktop`   | Desktop: menu lateral com nomes, cabeçalho com busca em campo, detalhe |
 * |              |                   | em coluna ao lado ou em gaveta (`DetailDrawer`), Clínica com a lista   |
 * |              |                   | das áreas, Início em duas colunas.                                     |
 * | ≥ 1440       | (só CSS)          | Desktop largo: só folgas e larguras máximas.                          |
 */
export const BREAKPOINT = {
  /** Celular estreito; só no CSS. */
  narrowPhone: 480,
  tablet: 768,
  wide: 1024,
  desktop: 1280,
  /** Desktop largo; só no CSS. */
  large: 1440,
} as const

export const MEDIA = {
  /** Celular: abaixo do tablet (`max-width` fecha 0,02 px antes, sem píxel com as duas regras). */
  phone: `(max-width: ${BREAKPOINT.tablet - 0.02}px)`,
  /** Do tablet para cima. */
  tablet: `(min-width: ${BREAKPOINT.tablet}px)`,
  /** Tablet deitado para cima. */
  wide: `(min-width: ${BREAKPOINT.wide}px)`,
  /** Desktop para cima. */
  desktop: `(min-width: ${BREAKPOINT.desktop}px)`,
} as const
