"""Troca o menu escuro de ícones (72 ou 84 px) dos mocks do desktop pelo menu lateral claro de 232 px da direção «Pele e luz».

Uso (a partir da raiz do repositório): python3 docs/design/tools/menu_claro.py docs/design [ficheiros...]
Sem ficheiros: desktop/*.dc.html (exceto *Escuro, que se passam à mão e levam as cores escuras). Lê cada nav vertical (aria-label «Áreas» ou «Principal») e refaz-a com
o que ela já tem: ligações com ícone e nome (aria-label), o item atual (aria-current). Acrescenta a clínica e «Ao vivo» no topo
e «N precisam de você» no fundo (DEC-284). O item atual leva o branco com --elevation-e1 (DEC-313); os restantes, o texto.
É idempotente: a nav nova tem `data-menu="claro"` e não volta a ser mexida.
"""
import glob, os, re, sys

E1 = '0 1px 2px rgba(33, 19, 57, 0.07), 0 8px 24px rgba(33, 19, 57, 0.08)'
# Cores por tema: os mocks *Escuro usam o mesmo menu com os tokens de colorDark (DEC-284 (vi), opção A, Paulo 14/12/2026).
CLARO = {'chao': '#F3EEFA', 'atual': '#FFFFFF', 'e1': E1, 'atual_ink': '#4C259E', 'texto': '#211339', 'texto2': '#5E5168',
         'care_tint': '#F9E1E8', 'care_ink': '#8C2F52', 'vivo': '#17604A', 'aviso_tint': '#FFF1D6', 'aviso_ink': '#7A4B00'}
ESCURO = {'chao': '#120C1E', 'atual': '#1B1430', 'e1': '0 1px 2px rgba(0, 0, 0, 0.40), 0 1px 1px rgba(0, 0, 0, 0.28)',
          'atual_ink': '#CBB8FF', 'texto': '#F1ECFA', 'texto2': '#B7AACB', 'care_tint': '#3A1A2A', 'care_ink': '#F2A7C3',
          'vivo': '#5CC590', 'aviso_tint': '#2B2210', 'aviso_ink': '#E5B25C'}
ICONS = {"Início": "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 11l8-7 8 7v9h-5v-6H9v6H4z\"></path></svg>", "Conversas": "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" aria-hidden=\"true\"><path d=\"M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z\"></path></svg>", "Acompanhar": "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" aria-hidden=\"true\"><path d=\"M6 4v16M12 4v10M18 4v6\"></path></svg>", "Agenda": "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"></rect><path d=\"M3 10h18M8 3v4M16 3v4\"></path></svg>", "Clientes": "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" aria-hidden=\"true\"><circle cx=\"9\" cy=\"8\" r=\"4\"></circle><path d=\"M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3\"></path></svg>", "Clínica": "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" aria-hidden=\"true\"><path d=\"M4 7h10M18 7h2M4 17h4M12 17h8\"></path><circle cx=\"16\" cy=\"7\" r=\"2\"></circle><circle cx=\"10\" cy=\"17\" r=\"2\"></circle></svg>"}
ALIAS = {'Funil': 'Acompanhar'}
NAV_RE = re.compile(r'<nav\b(?P<attrs>[^>]*aria-label="(?:Áreas|Principal|Navegação)"[^>]*)>(?P<body>.*?)</nav>', re.S)
ITEM_RE = re.compile(r'<(?P<tag>a|button)\b(?P<attrs>[^>]*)>(?P<inner>.*?)</(?P=tag)>', re.S)
TEXT_RE = re.compile(r'<(?P<tag>span|div)\b(?P<attrs>[^>]*)>(?P<inner>[^<]*)</(?P=tag)>', re.S)


def vertical_rail(attrs):
    return 'flex-direction:column' in attrs.replace(' ', '') and 'data-menu' not in attrs


def build(attrs, body, c=CLARO):
    items = []

    def label_of(attrs, inner):
        cands = []
        al = re.search(r'aria-label="([^"]+)"', attrs)
        if al:
            cands.append(al.group(1))
        cands.append(re.sub(r'<[^>]+>', ' ', inner))
        for c in cands:
            for w in re.findall(r'[A-Za-zÀ-ÿ]+', c):
                w = ALIAS.get(w, w)
                if w in ICONS:
                    return w
        return None

    def is_current(attrs):
        return 'aria-current' in attrs or 'class="on"' in attrs or 'font-weight: 600' in attrs.replace(';font', '; font') and 'color: #FFFFFF' in attrs

    for m in ITEM_RE.finditer(body):
        lab = label_of(m.group('attrs'), m.group('inner'))
        if lab:
            href = re.search(r'href="([^"]*)"', m.group('attrs'))
            items.append((lab, href.group(1) if href else '#', is_current(m.group('attrs')), ICONS[lab]))
    if len(items) < 4:
        items = []
        for m in TEXT_RE.finditer(body):
            lab = label_of('', m.group('inner'))
            if lab and m.group('inner').strip() in (lab, 'Funil'):
                a = m.group('attrs')
                items.append((lab, '#', 'aria-current' in a or 'font-weight:600' in a.replace(' ', ''), ICONS[lab]))
    if len(items) < 4:
        return None
    rows = []
    for label, href, current, svg in items:
        style = ('display:flex;align-items:center;gap:12px;min-height:48px;padding:0 16px;border-radius:16px;'
                 'text-decoration:none;font-size: 15px; line-height: 21px;')
        if current:
            style += 'background:%s;box-shadow:%s;color:%s;font-weight:600' % (c['atual'], c['e1'], c['atual_ink'])
        else:
            style += 'color:' + c['texto']
        rows.append('<a href="%s"%s style="%s">%s<span>%s</span></a>' % (
            href, ' aria-current="page"' if current else '', style, svg, label))
    top = ('<div style="display:flex;align-items:center;gap:12px;padding:4px 8px 16px">'
           '<div aria-hidden="true" style="width:40px;height:40px;border-radius:12px;background:' + c['care_tint'] + ';color:' + c['care_ink'] + ';'
           'display:flex;align-items:center;justify-content:center;font-weight:600;font-size: 14px; line-height: 20px">CB</div>'
           '<div style="min-width:0"><div style="font-size: 15px; line-height: 21px;font-weight:500">Clínica Bella Pele</div>'
           '<div style="font-size: 13px; line-height: 18px;color:' + c['texto2'] + ';display:flex;align-items:center;gap:6px">'
           '<span aria-hidden="true" style="width:7px;height:7px;border-radius:50%;background:' + c['vivo'] + '"></span>Ao vivo</div></div></div>')
    needs = ('<a href="#precisam" style="margin-top:auto;display:flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;'
             'border-radius:16px;background:' + c['aviso_tint'] + ';color:' + c['aviso_ink'] + ';text-decoration:none;font-size: 13px; line-height: 18px;font-weight:500">'
             '1 precisa de você</a>')
    return ('<nav aria-label="Áreas" data-menu="claro" style="flex:0 0 232px;width:232px;box-sizing:border-box;background:' + c['chao'] + ';'
            'display:flex;flex-direction:column;gap:4px;padding:16px 12px">' + top + ''.join(rows) + needs + '</nav>')


def process(src, c=CLARO):
    def repl(m):
        if not vertical_rail(m.group('attrs')) and 'class="rl"' not in m.group('attrs'):
            return m.group(0)
        if 'data-menu' in m.group('attrs'):
            return m.group(0)
        new = build(m.group('attrs'), m.group('body'), c)
        return new or m.group(0)
    return NAV_RE.sub(repl, src)


def main():
    root = sys.argv[1]
    files = sys.argv[2:] or [f for f in glob.glob(os.path.join(root, 'desktop', '*.dc.html')) if 'Escuro' not in f]
    changed = 0
    for f in sorted(files):
        s = open(f).read()
        n = process(s, ESCURO if 'Escuro' in os.path.basename(f) else CLARO)
        if n != s:
            open(f, 'w').write(n)
            changed += 1
            print('menu claro:', os.path.basename(f))
    print('%d ficheiro(s) alterado(s)' % changed)


main()
