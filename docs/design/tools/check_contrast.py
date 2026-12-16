"""Valida os pares de contraste declarados em tokens.json (WCAG 2.1).

Uso: python3 docs/design/tools/check_contrast.py
Sai com código 1 se algum par ficar abaixo do mínimo; use no CI. Só biblioteca padrão.
"""
import json, os, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
t = json.load(open(os.path.join(ROOT, 'tokens.json')))

def resolve(path, theme='color'):
    node = t[theme]
    for part in path.split('.'):
        node = node[part]
    return node

def lum(h):
    h = h.lstrip('#')
    r, g, b = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    f = lambda c: c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)

def ratio(a, b):
    la, lb = lum(a), lum(b)
    if la < lb: la, lb = lb, la
    return (la + 0.05) / (lb + 0.05)

fails = 0
total = 0
for theme, label in (('color', 'claro'), ('colorDark', 'escuro')):
    for p in t['contrastPairs']:
        total += 1
        r = ratio(resolve(p['fg'], theme), resolve(p['bg'], theme))
        ok = r >= p['min']
        fails += 0 if ok else 1
        print('%s %5.2f (mín %.1f)  [%s] %s sobre %s — %s' % ('OK   ' if ok else 'FALHA', r, p['min'], label, p['fg'], p['bg'], p['use']))

# Acentos da clínica (DEC-340): cada um tem de trazer todas as chaves que muda e passar, nos dois
# temas, os pares que tocam primary.* ou field.focus* e os accentPairs. Um acento sem um par não entra.
ACCENT_KEYS = {'primary': ('base', 'ink', 'tint', 'border', 'fill', 'onFill'), 'field': ('focusBorder', 'focusHalo')}
accent_pairs = [p for p in t['contrastPairs'] if 'primary.' in p['fg'] + p['bg'] or 'field.focus' in p['fg'] + p['bg']]
accent_pairs += t.get('accentPairs', [])
for name, acc in t.get('accents', {}).items():
    if name.startswith('$'): continue
    for theme, label in (('color', 'claro'), ('colorDark', 'escuro')):
        missing = [g + '.' + k for g, keys in ACCENT_KEYS.items() for k in keys if k not in acc.get(theme, {}).get(g, {})]
        if missing:
            fails += 1
            print('FALHA acento %s [%s] sem %s' % (name, label, ', '.join(missing)))
            continue
        def res(path, theme=theme, acc=acc):
            g, k = path.split('.')
            if g in ACCENT_KEYS and k in ACCENT_KEYS[g]: return acc[theme][g][k]
            return resolve(path, theme)
        for p in accent_pairs:
            total += 1
            r = ratio(res(p['fg']), res(p['bg']))
            ok = r >= p['min']
            fails += 0 if ok else 1
            print('%s %5.2f (mín %.1f)  [acento %s, %s] %s sobre %s — %s' % ('OK   ' if ok else 'FALHA', r, p['min'], name, label, p['fg'], p['bg'], p['use']))
print('\n%d par(es) abaixo do mínimo' % fails if fails else '\nTodos os %d pares (claro e escuro) atendem ao mínimo' % total)
sys.exit(1 if fails else 0)
