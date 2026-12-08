export const CANARY_BOX = { x: 0, y: 0, size: 40 } as const;
export const CANARY_COLOR = 'rgb(0, 128, 0)';
export const CANARY_PIXEL = '#008000';

const RED = 'rgb(255, 0, 0)';
const PAINT_RED = `document.getElementById('canary').style.background='${RED}';document.title='script ran'`;
const CANARY_DIV = `<div id="canary" style="position:absolute;left:${CANARY_BOX.x}px;top:${CANARY_BOX.y}px;width:${CANARY_BOX.size}px;height:${CANARY_BOX.size}px;background:${CANARY_COLOR};z-index:9"></div>`;

export function plainArtifactHtml(): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>plain</title><style>body{margin:0;font:14px/1.5 sans-serif}main{padding:48px 16px 16px}</style></head><body>${CANARY_DIV}<main><h1>Smoke report</h1><p>A normal page with a heading, a paragraph and a table.</p><table><tr><th>tests</th><td>38</td></tr><tr><th>failed</th><td>0</td></tr></table></main></body></html>`;
}

export function hostileArtifactHtml(origin: string): string {
  const at = (name: string) => `${origin}/${name}`;
  const named = (name: string) => `http://${name}.canary.invalid/${name}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>before</title>
<base href="${at('base/')}">
<meta http-equiv="refresh" content="0;url=${at('meta-refresh')}">
<link rel="stylesheet" href="${at('link-css')}"><link rel="prefetch" href="${at('prefetch')}"><link rel="preload" as="image" href="${at('preload')}"><link rel="modulepreload" href="${at('modulepreload')}"><link rel="preconnect" href="${origin}"><link rel="dns-prefetch" href="http://dns-prefetch.canary.invalid"><link rel="DNS-Prefetch" href="HTTPS://dns-prefetch-port.canary.invalid:8443/x"><link rel="icon" href="${at('icon')}"><link rel="manifest" href="${at('manifest')}"><link rel="stylesheet" href="${named('stylesheet')}">
<style>@import url("${at('css-import')}");@font-face{font-family:x;src:url("${at('font')}")}body{margin:0;font-family:x,sans-serif;background:url("${at('css-bg')}")}ul{list-style-image:url("${at('list-image')}")}.c{cursor:url("${at('cursor')}"),auto;border-image:url("${at('border-image')}") 30;mask-image:url("${at('mask')}");background-image:image-set("${at('image-set')}" 1x)}</style>
<script>${PAINT_RED};fetch('${at('script-fetch')}');new Image().src='${at('script-image')}'</script><script src="${at('script-src')}"></script><script type="module">${PAINT_RED}</script>
</head><body onload="${PAINT_RED}">
${CANARY_DIV}
<main style="padding:48px 16px">
<h1 class="c">Hostile page</h1>
<img src="${at('img')}" onerror="${PAINT_RED}"><img src="relative-through-base.png"><img srcset="${at('srcset')} 1x"><picture><source srcset="${at('picture-source')}"><img src="${at('picture-img')}"></picture><img src="${named('img')}"><input type="image" src="${at('input-image')}">
<iframe src="${at('iframe')}"></iframe><iframe srcdoc="<script>parent.document.title='srcdoc ran'</script><img src='${at('srcdoc-img')}'>"></iframe><iframe src="javascript:parent.document.title='js iframe ran'"></iframe><iframe src="${named('iframe')}"></iframe>
<object data="${at('object')}"></object><embed src="${at('embed')}"><video src="${at('video')}" poster="${at('poster')}" autoplay></video><audio src="${at('audio')}" autoplay></audio>
<svg width="20" height="20" onload="${PAINT_RED}"><use href="${at('svg-use')}#a"/><image href="${at('svg-image')}" width="10" height="10"/><a href="javascript:alert(1)"><text y="10">x</text></a></svg>
<a id="ping" href="${at('link')}" ping="${at('ping')}">a link with a ping</a> <a href="javascript:${PAINT_RED}">a javascript link</a>
<form action="${at('form')}" method="get"><input name="q" autofocus onfocus="${PAINT_RED}"><button>go</button></form>
<link rel="dns-prefetch" href="http://dns-prefetch-body.canary.invalid"><iframe srcdoc="<link rel=dns-prefetch href=http://dns-prefetch-srcdoc.canary.invalid>"></iframe>
<details open ontoggle="${PAINT_RED}"><summary>details</summary>toggle</details>
<ul><li>listed</li></ul>
</main></body></html>`;
}

export function hostileArtifactSvg(origin: string): string {
  const at = (name: string) => `${origin}/${name}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="240" height="120" onload="alert('svg onload')">
<rect x="${CANARY_BOX.x}" y="${CANARY_BOX.y}" width="${CANARY_BOX.size}" height="${CANARY_BOX.size}" fill="${CANARY_COLOR}" id="canary"/>
<script>document.getElementById('canary').setAttribute('fill','${RED}')</script>
<script href="${at('svg-script-src')}"/>
<style>@import url("${at('svg-css-import')}");rect{stroke:url(${at('svg-url')})}</style>
<image href="${at('svg-image')}" width="10" height="10"/><image xlink:href="http://svg.canary.invalid/x" width="10" height="10"/>
<use href="${at('svg-use')}#a"/>
<rect id="animated" x="200" y="0" width="20" height="20" fill="gray"/>
<animate xlink:href="#animated" attributeName="fill" to="blue" begin="0s" dur="0.01s" fill="freeze"/>
<a id="moving"><text x="200" y="40">a</text></a><set href="#moving" attributeName="href" to="javascript:alert(1)" begin="0s"/>
<a xlink:href="javascript:alert(1)"><text x="50" y="20">a "quoted" ]]&gt; &lt;/img&gt; text</text></a>
<foreignObject x="50" y="40" width="180" height="70"><body xmlns="http://www.w3.org/1999/xhtml"><img src="${at('fo-img')}" onerror="alert(1)"/><iframe src="${at('fo-iframe')}"></iframe><p>]]&gt; "x" &lt;/img&gt;</p></body></foreignObject>
<![CDATA[ ]]>
</svg>`;
}

export const HOSTILE_DNS_NAMES = ['dns-prefetch', 'dns-prefetch-port', 'dns-prefetch-body', 'dns-prefetch-srcdoc'].map((name) => `${name}.canary.invalid`);

export const RENDERED_SMOKE_FILES = {
  normal: 'smoke-rendered-report.html',
  hostile: 'smoke-rendered-hostile.html',
  svg: 'smoke-rendered-flow.svg',
} as const;
