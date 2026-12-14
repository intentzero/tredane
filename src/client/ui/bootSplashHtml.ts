import { BONECO_MARKUP } from './boneco.generated'
import { OPENING_GESTURES, OPENING_LAST_KEY, OPENING_PHRASES } from './openingPhrases'

/**
 * DEC-316 — a abertura pintada no próprio `index.html`, antes de qualquer JavaScript do painel:
 * o chão do tema certo com três auras que derivam devagar (DEC-317), o boneco com um gesto
 * sorteado, o nome e uma frase. Fica por cima até a
 * primeira tela de verdade estar pronta (`ui/opening.tsx` tira-a), por isso não há branco nem
 * troca de telas de «Abrindo…». A página do cliente (`/c` e `/c/<token>`, a mesma regra de
 * `isClientWebPath`), o admin e a prova não a mostram.
 *
 * As cores são as dos tokens (tokens.css ainda não carregou nesta altura): o chão `#F3EEFA` /
 * `#120C1E` e o boneco com as cores do seu componente nos dois temas.
 */
export const BOOT_SPLASH_ID = 'boot-splash'
export const BOOT_SPLASH_MARK = '<!--boot-splash-->'
/** A rede de segurança tirou a abertura: a do React assume as esperas que faltam. */
export const BOOT_SPLASH_GONE = 'tredane:boot-splash-gone'

const SIZE = 140
/** Rede de segurança: sem JavaScript do painel ao fim disto, a abertura sai sozinha. */
export const BOOT_SPLASH_FAILSAFE_MS = 15_000
const FAILSAFE_MS = BOOT_SPLASH_FAILSAFE_MS

export function bootSplashHtml({ bonecoCss, wordmarkSvg }: { bonecoCss: string; wordmarkSvg: string }): string {
  const markup = Object.fromEntries(OPENING_GESTURES.map((g) => [g, BONECO_MARKUP[g].eyes]))
  // O nome oficial (DEC-050), com a cor pelo tema em vez de duas cópias do desenho.
  const wordmark = wordmarkSvg
    .replace(/<title>[^<]*<\/title>/, '')
    .replace(/ role="img"| aria-label="[^"]*"/g, '')
    .replace(/fill="#[0-9A-Fa-f]{3,8}"/g, 'fill="currentColor"')
    .replace('<svg ', '<svg class="boot-splash-name" aria-hidden="true" focusable="false" ')
  const style = `
html{background:#F3EEFA}
:root[data-theme='dark']{background:#120C1E}
@media (prefers-color-scheme: dark){:root:not([data-theme='light']){background:#120C1E}}
#${BOOT_SPLASH_ID}{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;box-sizing:border-box;overflow:hidden;background:#F3EEFA;color:#211339;font-family:Roboto,Helvetica,Arial,sans-serif;transition:opacity 240ms cubic-bezier(0.2,0,0,1);
--color-primary-base:#5C32C9;--color-primary-border:#CBB8FF;--color-primary-tint:#EEE8FB;--color-text-primary:#211339;--color-surface-card:#FFFFFF;--color-accent-fill:#D5FF55;--color-accent-on-fill:#211339;--color-care-border:#F0CBD6;--color-text-secondary:#5E5168;--aura-care:rgba(240,203,214,.75);--aura-primary:rgba(203,184,255,.6);--aura-success:rgba(23,96,74,.12)}
:root[data-theme='dark'] #${BOOT_SPLASH_ID}{background:#120C1E;color:#F1ECFA;--color-primary-base:#A48EF7;--color-primary-border:#6B4FC4;--color-primary-tint:#2D2150;--color-text-primary:#F1ECFA;--color-surface-card:#1B1430;--color-care-border:#6B3048;--color-text-secondary:#D6CCE8;--aura-care:rgba(107,48,72,.55);--aura-primary:rgba(107,79,196,.42);--aura-success:rgba(92,197,144,.14)}
@media (prefers-color-scheme: dark){:root:not([data-theme='light']) #${BOOT_SPLASH_ID}{background:#120C1E;color:#F1ECFA;--color-primary-base:#A48EF7;--color-primary-border:#6B4FC4;--color-primary-tint:#2D2150;--color-text-primary:#F1ECFA;--color-surface-card:#1B1430;--color-care-border:#6B3048;--color-text-secondary:#D6CCE8;--aura-care:rgba(107,48,72,.55);--aura-primary:rgba(107,79,196,.42);--aura-success:rgba(92,197,144,.14)}}
#${BOOT_SPLASH_ID}.boot-splash--out{opacity:0;pointer-events:none}
#${BOOT_SPLASH_ID}>:not(.boot-splash-aura){position:relative}
#${BOOT_SPLASH_ID} .boot-splash-aura{position:absolute;aspect-ratio:1;border-radius:50%;pointer-events:none;will-change:transform;animation:bootAuraA 22s ease-in-out infinite alternate}
#${BOOT_SPLASH_ID} .boot-splash-aura--care{width:max(52vw,460px);left:-170px;top:-120px;background:radial-gradient(closest-side,var(--aura-care),transparent)}
#${BOOT_SPLASH_ID} .boot-splash-aura--primary{width:max(56vw,520px);right:-230px;top:36%;background:radial-gradient(closest-side,var(--aura-primary),transparent);animation-name:bootAuraB;animation-duration:28s}
#${BOOT_SPLASH_ID} .boot-splash-aura--success{width:max(46vw,420px);left:-120px;bottom:-200px;background:radial-gradient(closest-side,var(--aura-success),transparent);animation-name:bootAuraC;animation-duration:34s}
@keyframes bootAuraA{to{transform:translate(70px,90px) scale(1.15)}}
@keyframes bootAuraB{to{transform:translate(-80px,-60px) scale(.95)}}
@keyframes bootAuraC{to{transform:translate(40px,-110px) scale(1.2)}}
#${BOOT_SPLASH_ID} .boot-splash-name{height:34px;width:auto;margin-top:4px}
#${BOOT_SPLASH_ID} .boot-splash-phrase{margin:4px 0 0;max-width:280px;min-height:44px;font-size:16px;line-height:22px;text-align:center;color:var(--color-text-secondary);text-wrap:balance;animation:bootIn 420ms 280ms cubic-bezier(0.2,0,0,1) both}
#${BOOT_SPLASH_ID} .boot-splash-name{animation:bootIn 420ms 120ms cubic-bezier(0.2,0,0,1) both}
@keyframes bootIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){#${BOOT_SPLASH_ID},#${BOOT_SPLASH_ID} *{animation:none!important;transition:none!important}}
${bonecoCss.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '')}`
  const script = `(function(){
var el=document.getElementById('${BOOT_SPLASH_ID}');if(!el)return;
var p=location.pathname.replace(/\\/+$/,'');
if(p==='/c'||/^\\/c\\/[^/]+$/.test(p)||p==='/admin'||p.indexOf('/admin/')===0||p.indexOf('/prova')===0){el.remove();var s=document.getElementById('${BOOT_SPLASH_ID}-style');if(s)s.remove();return}
var G=${JSON.stringify(OPENING_GESTURES)},F=${JSON.stringify(OPENING_PHRASES)},M=${JSON.stringify(markup)};
var last=null;try{last=localStorage.getItem('${OPENING_LAST_KEY}')}catch(e){}
var rest=F.filter(function(f){return f!==last});var f=rest[Math.floor(Math.random()*rest.length)];
var g=G[Math.floor(Math.random()*G.length)];
try{localStorage.setItem('${OPENING_LAST_KEY}',f)}catch(e){}
var svg=el.querySelector('svg.bn');svg.setAttribute('class','bn bn-'+g);svg.innerHTML=M[g];
el.querySelector('.boot-splash-phrase').textContent=f;
window.__tredaneOpening={gesture:g,phrase:f};
// Rede: se o painel não chegar a tirar a abertura (código que não carregou), ela não fica para sempre.
setTimeout(function(){var e=document.getElementById('${BOOT_SPLASH_ID}');if(e){e.remove();var t=document.getElementById('${BOOT_SPLASH_ID}-style');if(t)t.remove();window.dispatchEvent(new Event('${BOOT_SPLASH_GONE}'))}},${FAILSAFE_MS});
})()`
  const width = Math.round((SIZE * 80) / 84)
  return [
    `<style id="${BOOT_SPLASH_ID}-style">${style}</style>`,
    `<div id="${BOOT_SPLASH_ID}" aria-hidden="true">`,
    `<i class="boot-splash-aura boot-splash-aura--care"></i><i class="boot-splash-aura boot-splash-aura--primary"></i><i class="boot-splash-aura boot-splash-aura--success"></i>`,
    `<svg class="bn" viewBox="0 0 80 84" width="${width}" height="${SIZE}" aria-hidden="true" focusable="false"></svg>`,
    wordmark,
    `<p class="boot-splash-phrase"></p>`,
    `</div>`,
    `<script>${script}</script>`,
  ].join('')
}
