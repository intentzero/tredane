"""Aplica a DEC-307 aos mocks do celular a partir das medições de borda_a_borda_medir.mjs.

Uso (a partir da raiz do repositório, depois de render_previews.py ter gerado .tmp-html):
    node docs/design/tools/borda_a_borda_medir.mjs . /tmp/gutter.json
    python3 docs/design/tools/borda_a_borda.py docs/design /tmp/gutter.json
Superfície de largura inteira fora de folhas e diálogos: sem canto, sombra nem bordas laterais, com margin-inline negativo
e o texto no gutter de 16 px. Repetir até a medição não achar mais nada.
"""
import json, os, re, sys

design, data = sys.argv[1], json.load(open(sys.argv[2]))


def edge(body, left):
    parts = [p for p in body.split(';')]
    keep = []
    for p in parts:
        k = p.split(':', 1)[0].strip().lower() if ':' in p else ''
        if k in ('box-shadow', 'margin-inline'):
            continue
        if k == 'border-radius':
            keep.append('border-radius:0')
            continue
        keep.append(p)
    s = ';'.join(x for x in keep if x.strip())
    has_border = re.search(r'(^|;)\s*border\s*:\s*(?!0|none)', s)
    s += ';margin-inline:-%dpx' % left
    if has_border:
        s += ';border-left-width:0;border-right-width:0'
    return s


changed = 0
for f, items in data.items():
    src_path = os.path.join(design, 'mobile', f.replace('.html', '.dc.html'))
    if not os.path.exists(src_path):
        continue
    s = open(src_path).read()
    orig = s
    by_style = {}
    by_class = {}
    for e in items:
        if e['style'] and 'border-radius' in e['style']:
            by_style.setdefault(e['style'], []).append(e)
        elif e['cls']:
            for c in e['cls'].split():
                by_class.setdefault(c, []).append(e)
    for st, es in by_style.items():
        if all(x['full'] for x in es):
            new = edge(st, es[0]['left'])
            s = s.replace('style="%s"' % st, 'style="%s"' % new)
    for c, es in by_class.items():
        if not all(x['full'] for x in es):
            continue
        m = re.search(r'(\.%s)\{([^{}]*border-radius:\s*20px[^{}]*)\}' % re.escape(c), s)
        if m:
            s = s[:m.start(2)] + edge(m.group(2), es[0]['left']) + s[m.end(2):]
    if s != orig:
        open(src_path, 'w').write(s)
        changed += 1
print('mocks com borda a borda:', changed)

# A caixa de borda a borda põe o texto no gutter de 16 px (DEC-307).
import glob

n = 0
for f in glob.glob(design + '/mobile/*.dc.html'):
    s = open(f).read()
    def fix(m):
        body = m.group(1)
        if 'margin-inline:-' not in body or 'padding-inline:16px' in body:
            return m.group(0)
        pm = re.search(r'(?:^|;)\s*padding\s*:\s*([^;]+)', body)
        if not pm:
            return m.group(0)
        vals = pm.group(1).split()
        horiz = vals[1] if len(vals) >= 2 else vals[0]
        try:
            h = float(horiz.replace('px', ''))
        except ValueError:
            return m.group(0)
        if h < 16:
            return 'style="%s;padding-inline:16px"' % body
        return m.group(0)
    t = re.sub(r'style="([^"]*)"', fix, s)
    if t != s:
        open(f, 'w').write(t); n += 1
print('padding corrigido em', n)

