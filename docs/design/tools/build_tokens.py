"""Gera tokens.css (variáveis CSS) a partir de tokens.json.

Uso: python3 docs/design/tools/build_tokens.py
Só biblioteca padrão. Não edite tokens.css à mão.
"""
import json, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
t = json.load(open(os.path.join(ROOT, 'tokens.json')))
out = ['/* Gerado por tools/build_tokens.py a partir de tokens.json v%s (%s). Não edite à mão. */' % (t['version'], t['status']), ':root {']

def kebab(s):
    return ''.join('-' + c.lower() if c.isupper() else c for c in s)

def add(name, value):
    out.append('  --%s: %s;' % (name, value))

add('font-family', t['font']['family'])
# DEC-284: família de destaque (saudação, título de tela, número grande).
if t['font'].get('familyDisplay'): add('font-family-display', t['font']['familyDisplay'])
for k, v in t['font']['weight'].items(): add('font-weight-' + k, v)
for k, v in t['font']['size'].items(): add('font-size-' + k, '%dpx' % v)
for k, v in t['font']['lineHeight'].items(): add('line-height-' + kebab(k), v)
for k, v in t['font'].get('letterSpacing', {}).items(): add('letter-spacing-' + kebab(k), v)
for group, items in t['color'].items():
    for k, v in items.items(): add('color-%s-%s' % (kebab(group), kebab(k)), v)
for k, v in t['radius'].items(): add('radius-' + k, '%dpx' % v)
for k, v in t.get('elevation', {}).items(): add('elevation-' + k, v)
# Camadas (DEC-272): z-index com nome para o que se sobrepõe à tela.
for k, v in t.get('layer', {}).items(): add('layer-' + kebab(k), v)
for k, v in t['space'].items(): add('space-' + k, '%dpx' % v)
for k, v in t['size'].items():
    add('size-' + kebab(k), '%dpx' % v)
# Movimento (DEC-238): durações e curva das transições de tela.
# DEC-356: `sheet` e a curva própria para o que sobe de baixo.
for k in ('fast', 'base', 'slow', 'sheet'):
    add('motion-duration-' + k, '%dms' % t['motion']['duration%sMs' % k.capitalize()])
add('motion-easing-standard', t['motion']['easingStandard'])
add('motion-easing-sheet', t['motion']['easingSheet'])
out.append('}')

def dark_block(indent):
    lines = []
    for group, items in t['colorDark'].items():
        for k, v in items.items(): lines.append('%s--color-%s-%s: %s;' % (indent, kebab(group), kebab(k), v))
    for k, v in t.get('elevationDark', {}).items(): lines.append('%s--elevation-%s: %s;' % (indent, k, v))
    return lines

# Tema escuro (Confirmado, DEC-098): data-theme explícito vence; sem ele, segue o sistema.
out.append('/* Tema escuro (Confirmado, DEC-098) */')
out.append(':root[data-theme="dark"] {')
out += dark_block('  ')
out.append('  color-scheme: dark;')
out.append('}')
out.append('@media (prefers-color-scheme: dark) {')
out.append('  :root:not([data-theme="light"]) {')
out += dark_block('    ')
out.append('    color-scheme: dark;')
out.append('  }')
out.append('}')

def light_island_block(indent):
    # Os valores claros das mesmas chaves que o tema escuro troca.
    lines = []
    for group, items in t['colorDark'].items():
        for k in items: lines.append('%s--color-%s-%s: %s;' % (indent, kebab(group), kebab(k), t['color'][group][k]))
    for k in t.get('elevationDark', {}): lines.append('%s--elevation-%s: %s;' % (indent, k, t['elevation'][k]))
    return lines

# Ilha clara (DEC-290): um elemento com data-theme="light" pinta-se sempre no tema claro,
# mesmo dentro do tema escuro. Usado pelo boneco com disco (selo claro nos dois temas).
out.append('/* Ilha clara (DEC-290) */')
out.append('[data-theme="light"]:not(:root) {')
out += light_island_block('  ')
out.append('  color-scheme: light;')
out.append('}')
# Acentos da clínica (DEC-340): só a família primary e o foco do campo, sob [data-accent].
# Valem só na página da cliente, que põe data-accent no seu topo; o painel não o põe.
# Claro por defeito; escuro pelo data-theme explícito ou pelo sistema, como o resto dos tokens.
ACCENT_KEYS = {'primary': ('base', 'ink', 'tint', 'border', 'fill', 'onFill'), 'field': ('focusBorder', 'focusHalo')}

def accent_lines(acc, theme, indent):
    lines = []
    for group, keys in ACCENT_KEYS.items():
        for k in keys:
            lines.append('%s--color-%s-%s: %s;' % (indent, kebab(group), kebab(k), acc[theme][group][k]))
    return lines

for name, acc in t.get('accents', {}).items():
    if name.startswith('$'): continue
    out.append('/* Acento %s (DEC-340) */' % acc['label'])
    out.append('[data-accent="%s"] {' % name)
    out += accent_lines(acc, 'color', '  ')
    out.append('}')
    out.append(':root[data-theme="dark"] [data-accent="%s"], :root[data-theme="dark"][data-accent="%s"] {' % (name, name))
    out += accent_lines(acc, 'colorDark', '  ')
    out.append('}')
    out.append('@media (prefers-color-scheme: dark) {')
    out.append('  :root:not([data-theme="light"]) [data-accent="%s"], :root:not([data-theme="light"])[data-accent="%s"] {' % (name, name))
    out += accent_lines(acc, 'colorDark', '    ')
    out.append('  }')
    out.append('}')
# Densidade de toque (DEC-168): aparelho de toque recebe controles maiores; desktop fica na DEC-081.
touch = t.get('touch')
if touch:
    out.append('/* Densidade de toque (Confirmado, DEC-168) */')
    out.append('@media (pointer: coarse) {')
    out.append('  :root {')
    for k, v in touch.get('size', {}).items(): out.append('    --size-%s: %dpx;' % (kebab(k), v))
    for k, v in touch.get('fontSize', {}).items(): out.append('    --font-size-%s: %dpx;' % (kebab(k), v))
    out.append('  }')
    out.append('}')
# Letra do desktop (DEC-380): janela larga com ponteiro fino recebe letra e controles maiores.
# O Platform Admin marca a raiz com data-density="compact" e fica na DEC-081.
desktop = t.get('desktop')
if desktop:
    out.append('/* Letra do desktop (Confirmado, DEC-380) */')
    out.append('@media (min-width: %dpx) and (pointer: fine) {' % desktop['minWidth'])
    out.append("  :root:not([data-density='compact']) {")
    for k, v in desktop.get('size', {}).items(): out.append('    --size-%s: %dpx;' % (kebab(k), v))
    for k, v in desktop.get('fontSize', {}).items(): out.append('    --font-size-%s: %dpx;' % (kebab(k), v))
    out.append('  }')
    out.append('}')
open(os.path.join(ROOT, 'tokens.css'), 'w').write('\n'.join(out) + '\n')
print('tokens.css gerado com %d linhas' % len(out))
