"""Gera os ícones do app (PWA) por ambiente: produção violeta, staging âmbar.

Uso (a partir da raiz do repositório):
    uv run --with pillow python3 docs/design/tools/build_app_icons.py
Requer `rsvg-convert` (librsvg) no PATH.

Escreve em `public/icons/` os ficheiros servidos pelo painel e em
`docs/design/brand/icon/` as fontes SVG e o PNG de 1024. Os nomes levam a
versão (`ICON_VERSION`): o navegador só volta a buscar o ícone de uma app
instalada quando o endereço muda, por isso cada mudança de desenho sobe a
versão e `src/client/pwa/appIcons.ts` aponta para os nomes novos.

Escala do símbolo: `MARK_SCALE` é a escala do símbolo da grelha de 64 dentro de
um quadro de 64 (0,90 = o T e o ponto ocupam 77 % da altura). Com 0,90 toda a
tinta fica a menos de 40 % do lado a partir do centro, dentro do círculo seguro
do ícone «maskable» (Paulo, 18/12/2026; ver docs/product/decisions.md).
"""
import io, math, os, subprocess

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, '..', '..', '..')
PUBLIC = os.path.join(REPO, 'public')
BRAND = os.path.join(HERE, '..', 'brand', 'icon')

ICON_VERSION = 'v2'
MARK_SCALE = 0.90

LIGHT = '#F1ECFA'      # T marfim-lavanda
LIME = '#D5FF55'       # ponto

# ambiente: (nome do ficheiro, fundo)
ENVIRONMENTS = {
    'producao': '#211339',  # Tinta violeta
    'staging': '#7A4B00',   # Âmbar escuro (color.warning.ink); T a 6,4:1
}

MARK_PATH = 'M13 24H22A10 10 0 0 1 32 34V54M51 24H42A10 10 0 0 0 32 34'
MARK_DOT = (32, 10, 5.5)
MARK_STROKE = 10
MARK_BOX = (8, 4.5, 56, 59)  # limites da tinta (x0, y0, x1, y1)


def mark(scale_px):
    """Símbolo centrado num quadro de 64 * scale_px / 64 de lado."""
    x0, y0, x1, y1 = MARK_BOX
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    side = 64 * scale_px
    s = MARK_SCALE * scale_px
    tx, ty = side / 2 - cx * s, side / 2 - cy * s
    dx, dy, r = MARK_DOT
    return (f'<g transform="translate({tx:.3f} {ty:.3f}) scale({s:.5f})">'
            f'<path d="{MARK_PATH}" fill="none" stroke="{LIGHT}" stroke-width="{MARK_STROKE}" '
            f'stroke-linecap="round" stroke-linejoin="round"/>'
            f'<circle cx="{dx}" cy="{dy}" r="{r}" fill="{LIME}"/></g>')


def svg_doc(side, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side} {side}" '
            f'role="img" aria-label="Tredane"><title>Tredane</title>{body}</svg>\n')


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f:
        f.write(text)


def render_png(svg_path, size):
    out = subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size), svg_path],
                         check=True, capture_output=True).stdout
    return Image.open(io.BytesIO(out)).convert('RGBA')


def check_maskable_safe_zone():
    """Toda a tinta a menos de 40 % do lado, a partir do centro (círculo seguro)."""
    x0, y0, x1, y1 = MARK_BOX
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    r = MARK_STROKE / 2
    ends = [(13, 24, r), (51, 24, r), (32, 54, r), (MARK_DOT[0], MARK_DOT[1], MARK_DOT[2])]
    far = max(math.hypot(x - cx, y - cy) + rr for x, y, rr in ends) * MARK_SCALE
    assert far <= 0.40 * 64, f'símbolo sai do círculo seguro: {far / 64:.1%} do lado'


def main():
    check_maskable_safe_zone()
    v = ICON_VERSION
    for env, ground in ENVIRONMENTS.items():
        # Ícone do app: quadrado opaco a toda a área (o sistema arredonda ou recorta).
        app_svg = os.path.join(BRAND, f'tredane-icone-{env}.svg')
        write(app_svg, svg_doc(1024, f'<rect width="1024" height="1024" fill="{ground}"/>' + mark(16)))
        render_png(app_svg, 1024).convert('RGB').save(
            os.path.join(BRAND, f'tredane-icone-{env}-1024.png'), optimize=True)
        for size in (180, 192, 512):
            render_png(app_svg, size).convert('RGB').save(
                os.path.join(PUBLIC, 'icons', f'{env}-{size}.{v}.png'), optimize=True)

        # Favicon: placa arredondada, mesma escala do símbolo.
        fav = svg_doc(64, f'<rect width="64" height="64" rx="14" fill="{ground}"/>' + mark(1))
        fav_svg = os.path.join(PUBLIC, 'icons', f'{env}-favicon.{v}.svg')
        write(fav_svg, fav)
        write(os.path.join(BRAND, f'favicon-{env}.svg'), fav)
        render_png(fav_svg, 256).save(
            os.path.join(PUBLIC, 'icons', f'{env}-favicon.{v}.ico'), sizes=[(16, 16), (32, 32), (48, 48)])

    # Pedidos diretos a /favicon.* (sem <link>) recebem o de produção.
    prod_svg = os.path.join(PUBLIC, 'icons', f'producao-favicon.{v}.svg')
    with open(prod_svg) as f:
        write(os.path.join(PUBLIC, 'favicon.svg'), f.read())
    render_png(prod_svg, 256).save(os.path.join(PUBLIC, 'favicon.ico'), sizes=[(16, 16), (32, 32), (48, 48)])
    print('ok')


if __name__ == '__main__':
    main()
