# Boneco do símbolo Tredane, v2: braços que dobram (SMIL), olhar que pisca, peso e sombra.
import re
CSS = '''
.bn{flex:none;overflow:visible}
.bn path{fill:none;stroke:#5C32C9;stroke-width:10;stroke-linecap:round;stroke-linejoin:round}
.bn .bn-h{fill:#211339}.bn .bn-e{fill:#F1ECFA}.bn .bn-s{fill:rgba(33,19,57,.10)}
.bn.bn-dark path{stroke:#CBB8FF}.bn.bn-dark .bn-h{fill:#D5FF55}.bn.bn-dark .bn-e{fill:#211339}.bn.bn-dark .bn-s{fill:rgba(0,0,0,.25)}
.bn .bn-c{opacity:0}
.bn path.bn-x{fill:#D98AA6;stroke:none;opacity:0}
.bn .bn-still{display:none}
.bn-all{transform-origin:40px 71px;animation:bnBreath 4.1s ease-in-out infinite}
.bn-hg{transform-origin:40px 22px;animation:bnHead 5.3s ease-in-out infinite}
.bn-halo{transform-origin:40px 44px;animation:bnHalo 6.7s ease-in-out infinite}
@keyframes bnBreath{0%,100%{transform:none}50%{transform:translateY(-1.2px) scale(1.012,1.02)}}
@keyframes bnHead{0%,100%{transform:none}50%{transform:translateY(-1.4px)}}
@keyframes bnHalo{0%,100%{transform:none}50%{transform:scale(1.045)}}
@keyframes bnJump{0%,8%,62%,100%{transform:none}13%{transform:scale(1.08,.9)}22%{transform:translateY(-9px) scale(.95,1.06)}30%{transform:scale(1.05,.95)}34%{transform:none}38%{transform:scale(1.05,.94)}45%{transform:translateY(-5px) scale(.98,1.03)}53%{transform:scale(1.02,.98)}57%{transform:none}}
@keyframes bnConf{0%,16%{opacity:0;transform:translateY(6px) scale(.4)}24%{opacity:1;transform:none}52%{opacity:1;transform:translateY(-3px)}64%,100%{opacity:0;transform:translateY(8px)}}
@keyframes bnHop{0%,6%,56%,100%{transform:none}11%{transform:scale(1.09,.88)}20%{transform:translateY(-10px) scale(.95,1.06)}29%{transform:scale(1.05,.94)}33%{transform:none}36%{transform:scale(1.05,.93)}43%{transform:translateY(-6px)}50%{transform:scale(1.02,.98)}}
@keyframes bnDraw{0%,6%{stroke-dashoffset:1}32%,100%{stroke-dashoffset:0}}
@keyframes bnDrawB{0%,30%{stroke-dashoffset:1}48%,100%{stroke-dashoffset:0}}
@keyframes bnPopH{0%,46%{transform:translateY(14px) scale(0)}58%{transform:translateY(-3px) scale(1.15)}66%,100%{transform:none}}
@keyframes bnHugAll{0%,10%,74%,100%{transform:none}26%{transform:scale(1.06,.96)}36%{transform:scale(1.02,.99) rotate(-2.5deg)}48%{transform:scale(1.05,.97) rotate(2.5deg)}60%{transform:scale(1.04,.97)}}
@keyframes bnHeart{0%,24%{opacity:0;transform:translateY(8px) scale(.3)}34%{opacity:1;transform:scale(1.15)}40%{opacity:1;transform:none}46%{transform:scale(1.12)}52%{opacity:1;transform:translateY(-3px)}66%,100%{opacity:0;transform:translateY(-10px) scale(.8)}}
@keyframes bnSway{0%,100%{transform:rotate(-1.6deg)}50%{transform:rotate(1.6deg)}}
.bn-festejar .bn-all{animation:bnJump 6.1s ease-in-out infinite}.bn-festejar .bn-c{transform-origin:40px 30px;animation:bnConf 6.1s ease-out infinite}
.bn-pular .bn-all{animation:bnHop 5.9s ease-in-out infinite}
.bn-abracar .bn-all{animation:bnHugAll 7.7s ease-in-out infinite}.bn-abracar .bn-x{transform-origin:40px 12px;animation:bnHeart 7.7s ease-out infinite}
.bn-descansar .bn-all,.bn-acolher .bn-all{animation:bnSway 8.6s ease-in-out infinite}
.bn-confluir .bn-l,.bn-confluir .bn-r{stroke-dasharray:1;animation:bnDraw 6.7s cubic-bezier(.3,.7,.3,1) infinite}.bn-confluir .bn-b{stroke-dasharray:1;animation:bnDrawB 6.7s cubic-bezier(.3,.7,.3,1) infinite}.bn-confluir .bn-hg{animation:bnPopH 6.7s cubic-bezier(.3,.7,.3,1) infinite}.bn-confluir .bn-all{animation:none}
@media (prefers-reduced-motion:reduce){.bn *{animation:none!important}.bn-confluir path{stroke-dasharray:none}.bn .bn-live{display:none}.bn .bn-still{display:inline}}
'''
# Poses do braço esquerdo: mão, cotovelo, curva até ao ombro (40,46). O direito é o espelho.
P = dict(
 N='M21 36 L30 36 C35.5 36 40 40.5 40 46',
 UP='M24 20 L30 31 C33 36.5 40 40 40 46',
 UP2='M21 22 L29 32 C33 37 40 40 40 46',
 HI='M18 26 L28 33 C33 37 40 40.5 40 46',
 HI2='M25 19 L30 30 C33 36 40 40 40 46',
 OPEN='M18 31 L29 35 C35 37 40 40.5 40 46',
 LOW='M20 44 L29 39 C34.5 37 40 41 40 46',
 LOW2='M20 42 L29 38 C34.5 36.5 40 41 40 46',
 SHR='M19 30 L30 32 C35.5 32.5 40 39 40 46',
 HUG='M38 33 L31 26 C20 23 26 41 40 46',
 DIP='M21 39 L30 37.5 C35.5 37 40 40.5 40 46',
)
def mir(d):
    out=[]; i=0
    for tok in re.findall(r'[MLC]|-?\d+(?:\.\d+)?', d):
        if tok in 'MLC': out.append(tok); i=0
        else:
            out.append(('%g' % (80-float(tok))) if i%2==0 else tok); i+=1
    s=' '.join(out)
    return re.sub(r'([MLC]) ', r'\1', s)
B0='M40 46 Q40 56 40 66'
def bend(x): return f'M40 46 Q{40+x} 56 40 66'
OPEN_EYE='1.15'; SHUT='0.16'
# gesto: dur, kt, L, R, head (dx dy), body, eyes (ry) ou None = piscar
G = {
 'acenar': (7.9,[0,.08,.16,.22,.28,.34,.40,.52,1],['N','N','DIP','DIP','DIP','DIP','DIP','N','N'],['N','N','HI','HI2','HI','HI2','HI','N','N'],['0 0','0 0','2.5 -1.5','2 -1','2.5 -1.5','2 -1','2.5 -1.5','0 0','0 0'],[0,0,-1.5,-1.5,-1.5,-1.5,-1.5,0,0],None),
 'festejar': (6.1,[0,.1,.21,.3,.38,.5,.62,1],['N','LOW2','UP','UP2','UP','UP2','N','N'],['N','LOW2','UP','UP2','UP','UP2','N','N'],['0 0','0 1.5','0 -3','0 -1','0 -2.5','0 -1','0 0','0 0'],[0]*8,[1.15,1.15,.16,.16,.16,.16,1.15,1.15]),
 'acolher': (8.3,[0,.12,.28,.42,.56,.7,1],['N','N','OPEN','OPEN','OPEN','N','N'],['N','N','OPEN','OPEN','OPEN','N','N'],['0 0','0 0','0 2.5','0 0','0 2.5','0 0','0 0'],[0]*7,None),
 'abracar': (7.7,[0,.1,.26,.43,.6,.74,1],['N','OPEN','HUG','HUG','HUG','N','N'],['N','OPEN','HUG','HUG','HUG','N','N'],['0 0','0 -1','-1.5 3.5','1.5 3.5','0 3.5','0 0','0 0'],[0]*7,[1.15,1.15,.16,.16,.16,1.15,1.15]),
 'olhar': (9.1,[0,.1,.2,.4,.55,.75,.9,1],['N','N','DIP','DIP','N','N','N','N'],['N','N','N','N','DIP','DIP','N','N'],['0 0','0 0','-6 0.5','-6 0.5','6 0.5','6 0.5','0 0','0 0'],[0,0,-2.5,-2.5,2.5,2.5,0,0],None),
 'pular': (5.9,[0,.06,.11,.2,.3,.36,.43,.52,1],['N','N','LOW2','UP2','N','DIP','OPEN','N','N'],['N','N','LOW2','UP2','N','DIP','OPEN','N','N'],['0 0','0 0','0 2','0 -3','0 1','0 1.5','0 -2','0 0','0 0'],[0]*9,None),
 'esperar': (2.6,[0,.125,.25,.375,.5,.625,.75,.875,1],['DIP','N','N','N','N','N','N','N','DIP'],['N','N','N','N','DIP','N','N','N','N'],['-19 4','-11 -6','0 -10','11 -6','19 4','11 -6','0 -10','-11 -6','-19 4'],[1.5,.7,0,-.7,-1.5,-.7,0,.7,1.5],None),
 'encolher': (7.3,[0,.12,.22,.4,.52,1],['N','N','SHR','SHR','N','N'],['N','N','SHR','SHR','N','N'],['0 0','0 0','3 2.5','3 2.5','0 0','0 0'],[0,0,1.5,1.5,0,0],None),
 'descansar': (6.4,[0,.5,1],['LOW','LOW2','LOW'],['LOW','LOW2','LOW'],['2 4','2 2.6','2 4'],[1,1,1],[.16,.16,.16]),
 'confluir': None,
}
SPL='.42 0 .2 1'
def anim(attr, dur, kt, vals, kind='animate', extra=''):
    ks=';'.join([SPL]*(len(kt)-1))
    return f'<{kind} attributeName="{attr}"{extra} dur="{dur}s" repeatCount="indefinite" calcMode="spline" keyTimes="{";".join("%g"%k for k in kt)}" keySplines="{ks}" values="{";".join(str(v) for v in vals)}"></{kind}>'
def boneco(size=96, variant='acenar', halo=None, dark=False, delay=0, eyes=None):
    if eyes is None: eyes = size >= 88
    g = G[variant]
    h = f'<circle class="bn-halo" cx="40" cy="44" r="38" fill="{halo}"></circle>' if halo else ''
    extra = ''
    if variant == 'festejar':
        extra = ''.join(f'<circle class="bn-c" cx="{x}" cy="{y}" r="{r}" fill="{c}" style="animation-delay: {d}ms"></circle>' for x, y, r, c, d in [(12, 14, 2.6, '#D98AA6', 0), (68, 12, 2.2, '#3FA57F', 90), (22, 4, 1.8, '#5C32C9', 160), (60, 2, 2.4, '#E0A93A', 40), (74, 26, 1.8, '#D98AA6', 200), (6, 28, 2, '#3FA57F', 120)])
    if variant == 'abracar':
        extra = '<path class="bn-x" d="M40 15c-4.2-3.2-7-5.7-7-8.7a3.7 3.7 0 0 1 7-1.9 3.7 3.7 0 0 1 7 1.9c0 3-2.8 5.5-7 8.7z"></path>'
    aL=aR=aB=aH=aE1=aE2=aS=''
    eye_anim = lambda cx: anim('ry', 4.7, [0,.9,.94,.98,1], [OPEN_EYE,OPEN_EYE,SHUT,OPEN_EYE,OPEN_EYE])
    if g:
        dur,kt,L,R,H,B,E = g
        aL=anim('d',dur,kt,[P[k] for k in L]); aR=anim('d',dur,kt,[mir(P[k]) for k in R])
        aB=anim('d',dur,kt,[bend(x) for x in B])
        aH=anim('transform',dur,kt,H,'animateTransform',' type="translate"')
        if E: eye_anim = lambda cx: anim('ry',dur,kt,E)
        if variant=='olhar':
            aE1=anim('cx',dur,kt,[38+ (-1.2 if '-6' in v else 1.2 if v.startswith('6') else 0) for v in H]); aE2=anim('cx',dur,kt,[42+ (-1.2 if '-6' in v else 1.2 if v.startswith('6') else 0) for v in H])
    if variant in ('festejar','pular'):
        aS=anim('rx',6.1 if variant=='festejar' else 5.9,[0,.1,.21,.33,.45,.57,1],[12,13,8,12,10,12,12])
    e = f'<ellipse class="bn-e" cx="38" cy="21.6" rx=".95" ry="{OPEN_EYE}">{eye_anim(38)}{aE1}</ellipse><ellipse class="bn-e" cx="42" cy="21.6" rx=".95" ry="{OPEN_EYE}">{eye_anim(42)}{aE2}</ellipse>' if eyes else ''
    es = '<ellipse class="bn-e" cx="38" cy="21.6" rx=".95" ry="1.15"></ellipse><ellipse class="bn-e" cx="42" cy="21.6" rx=".95" ry="1.15"></ellipse>' if eyes else ''
    st = f' style="animation-delay: -{delay}ms"' if delay else ''
    live = f'<g class="bn-live"><ellipse class="bn-s" cx="40" cy="74" rx="12" ry="2.2">{aS}</ellipse>{extra}<g class="bn-all"{st}><path class="bn-l" pathLength="1" d="{P["N"]}">{aL}</path><path class="bn-r" pathLength="1" d="{mir(P["N"])}">{aR}</path><path class="bn-b" pathLength="1" d="{B0}">{aB}</path><g>{aH}<g class="bn-hg"><circle class="bn-h" cx="40" cy="22" r="5.5"></circle>{e}</g></g></g></g>'
    still = f'<g class="bn-still"><path d="{P["N"]}"></path><path d="{mir(P["N"])}"></path><path d="{B0}"></path><circle class="bn-h" cx="40" cy="22" r="5.5"></circle>{es}</g>'
    return f'''<svg class="bn bn-{variant}{' bn-dark' if dark else ''}" viewBox="0 0 80 84" aria-hidden="true" style="width: {int(size*80/84)}px; height: {size}px">{h}{live}{still}</svg>'''


# --- Geração para o código (DEC-284) ---------------------------------------------------------
# Uso: python3 docs/design/tools/boneco.py
# Escreve src/client/ui/boneco.generated.ts com o miolo do SVG de cada gesto (com e sem olhos).
# O componente (src/client/ui/Boneco.tsx) desenha o <svg>, o halo e as classes; as cores vêm
# dos tokens em src/client/ui/boneco.css. Não edite o ficheiro gerado à mão.
def inner(variant, eyes):
    svg = boneco(size=96, variant=variant, eyes=eyes)
    return svg[svg.index('>') + 1:svg.rindex('</svg>')]

if __name__ == '__main__':
    import json, os
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..')
    names = [k for k in G]
    out = ['/* Gerado por docs/design/tools/boneco.py. Não edite à mão. */',
           'export const BONECO_GESTOS = [' + ', '.join("'%s'" % n for n in names) + '] as const',
           'export type BonecoGesto = (typeof BONECO_GESTOS)[number]',
           'export const BONECO_MARKUP: Record<BonecoGesto, { eyes: string; plain: string }> = {']
    for n in names:
        out.append('  %s: { eyes: %s, plain: %s },' % (n, json.dumps(inner(n, True), ensure_ascii=False), json.dumps(inner(n, False), ensure_ascii=False)))
    out.append('}')
    path = os.path.join(root, 'src', 'client', 'ui', 'boneco.generated.ts')
    open(path, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    print('boneco.generated.ts: %d gestos' % len(names))
