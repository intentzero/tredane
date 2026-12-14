"""Passa os mocks para a direção «Pele e luz» (DEC-284) por regras, bloco a bloco.

Uso (a partir da raiz do repositório): python3 docs/design/tools/pele_e_luz.py docs/design [ficheiros...]
Depois: python3 docs/design/tools/render_previews.py (refaz os PNG) e borda_a_borda_medir.mjs + borda_a_borda.py (DEC-307 no celular).
É idempotente: uma segunda passagem não muda nada.
Sem ficheiros: mobile/, desktop/, presenca/, admin/ (*.dc.html, exceto *Escuro*) e cliente/*.html.

Regras (cada bloco de declarações: corpo de regra CSS ou atributo style=""):
  1. Fonte: Inter -> Roboto; link do Google Fonts com Roboto e Fraunces 500.
  2. Título e número grande (20 px ou mais, peso 600/700, sem fundo nem tamanho fixo): Fraunces 500.
  3. Botão (button/a ou seletor com btn, ou bloco com altura de controlo e conteúdo centrado),
     com canto de 6 a 12 px e fundo ou borda: cápsula (999px). Quadrados ficam.
  4. Cartão branco com canto de 10 a 16 px e enchimento ou borda: canto de 20 px e --elevation-e1.
     Campos (borda de controlo) ficam. Painel tingido com enchimento: canto de 20 px.
  5. Sombras antigas: e1, e2 ou e3 conforme o desfoque.
  6. Balão enviado (canto de 4 px em baixo à direita e fundo tingido): violeta cheio (#4C259E)
     com texto branco, também nos filhos (DEC-312).
"""
import glob, os, re, sys

E1 = '0 1px 2px rgba(33, 19, 57, 0.07), 0 8px 24px rgba(33, 19, 57, 0.08)'
E2 = '0 2px 4px rgba(76, 37, 158, 0.08), 0 12px 28px rgba(76, 37, 158, 0.12)'
E3 = '0 4px 8px rgba(76, 37, 158, 0.08), 0 24px 56px rgba(76, 37, 158, 0.20)'
TOKEN_SHADOWS = {E1, E2, E3}
VIOLET = '#4C259E'
WHITES = {'#fff', '#ffffff', 'white', 'var(--card)', 'var(--surface)', 'var(--sf)', 'var(--raised)'}
TINTS_OUT = {'#ede4ff', '#eee8fb', '#ddf1e8', '#e7f1f1', '#d9f2ee', '#f6f2ff',
             'var(--prt)', 'var(--out)', 'var(--sunk)', 'var(--okt)', 'var(--ait)'}
CONTROL_BORDERS = ('#8e7fa8', 'var(--ctl)', 'var(--control)')
FONT_LINK = ('<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500'
             '&family=Roboto:wght@400;500;600;700&display=swap" rel="stylesheet">')
DISPLAY = 'Fraunces,Georgia,serif'

stats = {}


def bump(k):
    stats[k] = stats.get(k, 0) + 1


class D(list):
    """Lista de (prop, valor); guarda o texto original de cada parte para não mexer no resto."""


def parse(body):
    out = D()
    out.raw = {}
    out.trail = body.endswith(';')
    for part in body.split(';'):
        if ':' not in part:
            if part.strip():
                out.append((None, part))
            continue
        k, v = part.split(':', 1)
        item = (k.strip().lower(), v.strip())
        out.raw[len(out)] = (item, part)
        out.append(item)
    return out


def dump(decls, sep=';'):
    parts = []
    raw = getattr(decls, 'raw', {})
    for i, (k, v) in enumerate(decls):
        if k is None:
            parts.append(v)
        elif i in raw and raw[i][0] == (k, v):
            parts.append(raw[i][1])
        else:
            parts.append('%s:%s' % (k, v))
    s = sep.join(parts)
    if getattr(decls, 'trail', False) and not s.endswith(';'):
        s += ';'
    return s


def get(decls, k):
    for kk, v in decls:
        if kk == k:
            return v
    return None


def setv(decls, k, v):
    for i, (kk, _) in enumerate(decls):
        if kk == k:
            decls[i] = (k, v)
            return
    decls.append((k, v))


def px(v):
    m = re.match(r'^(\d+(?:\.\d+)?)px$', (v or '').strip())
    return float(m.group(1)) if m else None


def radius_px(decls):
    r = get(decls, 'border-radius')
    if r is None:
        return None
    vals = r.split()
    nums = [px(x) for x in vals]
    if len(vals) == 1:
        return nums[0]
    return None


def background(decls):
    b = get(decls, 'background') or get(decls, 'background-color')
    return (b or '').strip().lower()


def has_border(decls):
    b = get(decls, 'border')
    return b is not None and b.strip() not in ('0', 'none', '0px')


def is_square(decls):
    w, h = px(get(decls, 'width')), px(get(decls, 'height'))
    return w is not None and h is not None and w == h


def shadow_for(value):
    blurs = [float(x) for x in re.findall(r'\b\d+(?:\.\d+)?px\s+(\d+(?:\.\d+)?)px', value)]
    m = max(blurs) if blurs else 0
    return E1 if m <= 8 else (E2 if m <= 28 else E3)


def is_out_bubble(decls, selector=''):
    bg = background(decls)
    corner = get(decls, 'border-bottom-right-radius')
    r = get(decls, 'border-radius') or ''
    four = (corner and px(corner) == 4) or re.match(r'^\d+px \d+px 4px \d+px$', r.strip() or 'x')
    if selector and re.search(r'\.out\b', selector) and bg in TINTS_OUT:
        return True
    right = (get(decls, 'align-self') or '').strip() == 'flex-end' or (get(decls, 'margin-left') or '').strip() == 'auto'
    wide = (get(decls, 'max-width') or '').endswith('%') or (get(decls, 'width') or '').endswith('%')
    if right and wide and bg in TINTS_OUT:
        return True
    return bool(four) and bg in TINTS_OUT


def transform(decls, tag='', selector='', multiline=False):
    """Muda decls no lugar. Devolve True se é um balão enviado (para pintar os filhos)."""
    changed_bubble = False
    fam = get(decls, 'font-family')
    if fam and 'inter' in fam.lower():
        setv(decls, 'font-family', 'Roboto,Arial,sans-serif')
        bump('fonte Inter')

    # 6. balão enviado
    if is_out_bubble(decls, selector):
        for i, (k, v) in enumerate(decls):
            if k in ('background', 'background-color'):
                decls[i] = (k, VIOLET)
        if get(decls, 'border-color'):
            setv(decls, 'border-color', VIOLET)
        b = get(decls, 'border')
        if b and b.strip() not in ('0', 'none'):
            setv(decls, 'border', '1px solid ' + VIOLET)
        setv(decls, 'color', '#FFFFFF')
        if radius_px(decls) == 20:
            setv(decls, 'border-radius', '16px')
        bump('balão enviado')
        return True

    bg = background(decls)
    size = px(get(decls, 'font-size'))
    weight = (get(decls, 'font-weight') or '').strip()
    r = radius_px(decls)
    selector_l = selector.lower()

    # 2. título e número grande
    if size and (size >= 20 or (tag == 'h1' and size >= 18)) and weight in ('600', '700', 'bold') and not bg and \
            get(decls, 'width') is None and get(decls, 'height') is None and tag not in ('button',):
        setv(decls, 'font-family', DISPLAY)
        setv(decls, 'font-weight', '500')
        bump('título Fraunces')

    # 3. botão
    h = px(get(decls, 'height')) or px(get(decls, 'min-height'))
    column = (get(decls, 'flex-direction') or '').strip() == 'column'
    # quadro com várias linhas (ex.: triagem) não é botão em cápsula: é cartão de 20 px
    # o mesmo vale para a ligação ou o botão com duas ou mais linhas em blocos (ex.: quadros dos canais)
    small = h is not None and h <= 52
    if ((tag == 'button' or re.search(r'btn|button', selector_l)) and (column or (h is not None and h > 52))) or \
            (tag in ('button', 'a') and multiline and not small):
        if r is not None and 6 <= r <= 12:
            setv(decls, 'border-radius', '20px')
            bump('quadro-botão 20 px')
        return False
    centered = (get(decls, 'justify-content') or '').strip() == 'center' or \
        (get(decls, 'place-items') or '').strip() == 'center' or (get(decls, 'text-align') or '') == 'center'
    # células iguais numa linha (ex.: as seis casas do código) são campos, não botões
    cell = tag not in ('button', 'a') and (get(decls, 'flex') or '').strip().startswith('1 1 0')
    buttonish = tag in ('button', 'a') or re.search(r'btn|button|\.cta\b', selector_l) or \
        (h is not None and 32 <= h <= 56 and centered and not cell)
    painted = (bg and bg not in ('none', 'transparent')) or has_border(decls)
    if r is not None and 6 <= r <= 12 and buttonish and painted and not is_square(decls) \
            and get(decls, 'width') is None:
        setv(decls, 'border-radius', '999px')
        bump('botão cápsula')
        return False

    # balão recebido: canto do balão (16 px) e sombra e1, como no painel
    mw = get(decls, 'max-width') or ''
    if mw.endswith('%') and r is not None and 10 <= r <= 16 and bg in WHITES:
        if get(decls, 'box-shadow') is None:
            setv(decls, 'box-shadow', E1)
            bump('balão recebido e1')
        return False

    # 4. cartão
    border = (get(decls, 'border') or '').lower()
    field = any(c in border for c in CONTROL_BORDERS)
    padded = get(decls, 'padding') is not None
    if r is not None and 10 <= r <= 16 and not field and not buttonish and (h is None or h > 56):
        if bg in WHITES and (padded or has_border(decls)):
            setv(decls, 'border-radius', '20px')
            if get(decls, 'box-shadow') is None:
                setv(decls, 'box-shadow', E1)
            bump('cartão 20 px + e1')
        elif bg and bg not in ('none', 'transparent') and padded and not is_square(decls):
            setv(decls, 'border-radius', '20px')
            bump('painel tingido 20 px')

    # 5. sombras antigas
    sh = get(decls, 'box-shadow')
    if sh and sh.strip() not in ('none',) and sh.strip() not in TOKEN_SHADOWS and 'inset' not in sh \
            and 'rgba' in sh:
        setv(decls, 'box-shadow', shadow_for(sh))
        bump('sombra para token')
    return changed_bubble


def recolor_white(fragment):
    """Dentro de um balão enviado: cor do texto e traços explícitos passam a branco."""
    def fix_style(m):
        decls = parse(m.group(2))
        for i, (k, v) in enumerate(decls):
            if k == 'color':
                decls[i] = (k, '#FFFFFF')
        return m.group(1) + dump(decls, ';') + m.group(3)
    def fix_bg(m):
        decls = parse(m.group(2))
        for i, (k, v) in enumerate(decls):
            if k in ('background', 'background-color') and v.strip().lower() in TINTS_OUT | WHITES:
                decls[i] = (k, 'transparent')
            if k.startswith('border') and '#' in v:
                decls[i] = (k, re.sub(r'#[0-9A-Fa-f]{6}', 'rgba(255, 255, 255, 0.3)', v))
        return m.group(1) + dump(decls, ';') + m.group(3)
    fragment = re.sub(r'(style=")([^"]*)(")', fix_bg, fragment)
    fragment = re.sub(r'(style=")([^"]*)(")', fix_style, fragment)
    fragment = re.sub(r'(stroke|fill)="#(?!FFFFFF|fff)[0-9A-Fa-f]{3,6}"', r'\1="#FFFFFF"', fragment)
    return fragment


TAG_RE = re.compile(r'<(/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(/?)>')
VOID = {'br', 'img', 'input', 'meta', 'link', 'hr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'source', 'use'}


def element_end(src, start, tag):
    depth = 0
    for m in TAG_RE.finditer(src, start):
        name = m.group(2).lower()
        if name != tag:
            continue
        if m.group(1):
            depth -= 1
            if depth == 0:
                return m.end()
        elif not m.group(4):
            depth += 1
    return None


def process_html(src):
    # <style>: regras CSS
    def fix_css(block):
        css = block.group(2)
        extra = []

        def fix_rule(m):
            sel, body = m.group(1), m.group(2)
            if '{{' in body:
                return m.group(0)
            decls = parse(body)
            before = dump(decls, ';')
            bubble = transform(decls, selector=sel)
            if bubble:
                sels = ', '.join(s.strip() + ' *' for s in sel.split(','))
                extra.append('%s{color:#FFFFFF !important;stroke:currentColor}' % sels)
            after = dump(decls, ';')
            return sel + '{' + (after if after != before else body) + '}'
        css = re.sub(r'([^{}]+)\{([^{}]*)\}', fix_rule, css)
        if extra:
            css = css.rstrip() + '\n/* Pele e luz: balão enviado violeta (DEC-312) */\n' + '\n'.join(extra) + '\n'
        return block.group(1) + css + block.group(3)
    src = re.sub(r'(<style>)(.*?)(</style>)', fix_css, src, flags=re.S)

    # style="" em linha, com o nome da etiqueta
    out, pos = [], 0
    bubbles = []
    for m in TAG_RE.finditer(src):
        if m.group(1):
            continue
        attrs = m.group(3)
        sm = re.search(r'\sstyle="([^"]*)"', attrs)
        if not sm or '{{' in sm.group(1):
            continue
        body = sm.group(1)
        decls = parse(body)
        before = dump(decls, ';')
        tag = m.group(2).lower()
        multiline = False
        if tag in ('a', 'button'):
            end = element_end(src, m.start(), tag)
            multiline = end is not None and len(re.findall(r'<(?:div|p)\b', src[m.end():end])) >= 2
        bubble = transform(decls, tag=tag, multiline=multiline)
        after = dump(decls, ';')
        if after != before:
            new_attrs = attrs[:sm.start(1)] + after + attrs[sm.end(1):]
            out.append((m.start(3), m.end(3), new_attrs))
        if bubble:
            bubbles.append((m.start(), m.group(2).lower()))
    # aplicar de trás para a frente para manter posições
    for s, e, t in reversed(out):
        src = src[:s] + t + src[e:]
    # balões: recolorir os filhos (recalcula posições depois das trocas)
    if bubbles:
        res, last = [], 0
        idx = 0
        while True:
            m = re.search(r'<(div|p|span|section|li|article)\b[^>]*style="[^"]*background:#4C259E[^"]*"[^>]*>', src[last:])
            if not m:
                break
            start = last + m.start()
            tag = m.group(1)
            end = element_end(src, start, tag)
            if end is None:
                break
            open_end = last + m.end()
            src = src[:open_end] + recolor_white(src[open_end:end]) + src[end:]
            last = end
            idx += 1

    # fonte: link com Roboto e Fraunces
    src = re.sub(r'<link[^>]*fonts\.googleapis\.com/css2[^>]*>', FONT_LINK, src, count=1)
    if 'fonts.googleapis.com/css2' not in src and '<helmet>' in src:
        src = src.replace('<helmet>', '<helmet>\n' + FONT_LINK, 1)
    elif 'fonts.googleapis.com/css2' not in src and '</head>' in src:
        src = src.replace('</head>', FONT_LINK + '\n</head>', 1)
    # links duplicados do Google Fonts depois do primeiro
    first = src.find(FONT_LINK)
    if first >= 0:
        tail = src[first + len(FONT_LINK):]
        tail = re.sub(r'\n?<link[^>]*fonts\.googleapis\.com/css2[^>]*>', '', tail)
        src = src[:first + len(FONT_LINK)] + tail
    return src


def main():
    root = sys.argv[1]
    files = sys.argv[2:]
    if not files:
        for d in ('mobile', 'desktop', 'presenca', 'admin'):
            files += [f for f in glob.glob(os.path.join(root, d, '*.dc.html')) if 'Escuro' not in f]
        files += glob.glob(os.path.join(root, 'cliente', '*.html'))
    changed = 0
    for f in sorted(files):
        s = open(f).read()
        n = process_html(s)
        if n != s:
            open(f, 'w').write(n)
            changed += 1
    print('%d ficheiro(s) alterado(s)' % changed)
    for k, v in sorted(stats.items()):
        print('  %-22s %d' % (k, v))


main()
