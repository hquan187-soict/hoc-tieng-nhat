// Redraws the iPhone images from apps/web/src/art.tsx. Run by hand after the web art changes: node scripts/ios_art.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const web = new URL('../apps/web/', import.meta.url)
const assets = new URL('../apps/ios/HTN/Assets.xcassets/Art/', import.meta.url)
const require = createRequire(new URL('package.json', web))
const load = (name) => import(pathToFileURL(require.resolve(name)))
const { createServer } = await load('vite')
const { createElement } = (await load('react')).default
const { renderToStaticMarkup } = (await load('react-dom/server')).default
const server = await createServer({ root: fileURLToPath(web), logLevel: 'error', server: { middlewareMode: true, ws: false }, appType: 'custom' })
const art = await server.ssrLoadModule('/src/art.tsx')
const source = readFileSync(new URL('src/art.tsx', web), 'utf8')
const css = readFileSync(new URL('src/app.css', web), 'utf8')
await server.close()

const colors = new Map([...css.matchAll(/--([\w-]+):\s*(?:light-dark\((#\w+),\s*(#\w+)\)|(#\w+))\s*;/g)]
  .map(([, name, light, dark, both]) => [name, [light ?? both, dark ?? both]]))
const paint = (svg, night, level) => svg.replace(/var\(--([\w-]+)\)/g, (_, name) => {
  const color = colors.get(name === 'route' ? level.toLowerCase() : name)
  if (!color) throw new Error('No colour for ' + name)
  return color[night]
})
const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')
const file = ([x, y, width, height, shown = width], body, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${shown}" height="${shown * height / width}" viewBox="${x} ${y} ${width} ${height}"${extra}>${body}</svg>\n`

function save(name, versions, properties) {
  const folder = new URL(name + '.imageset/', assets)
  mkdirSync(folder, { recursive: true })
  versions.forEach((svg, night) => writeFileSync(new URL(night ? 'dark.svg' : 'light.svg', folder), svg))
  writeFileSync(new URL('Contents.json', folder), JSON.stringify({
    images: versions.map((_, night) => ({ filename: night ? 'dark.svg' : 'light.svg', idiom: 'universal',
      ...night ? { appearances: [{ appearance: 'luminosity', value: 'dark' }] } : {} })),
    info: { author: 'xcode', version: 1 }, properties: { 'preserves-vector-representation': true, ...properties },
  }, null, 2) + '\n')
}
const render = (part, props) => inner(renderToStaticMarkup(createElement(part, props)))
const both = (box, body, level) => [0, 1].map((night) => file(box, paint(body, night, level)))

rmSync(assets, { recursive: true, force: true })
mkdirSync(assets, { recursive: true })
writeFileSync(new URL('Contents.json', assets), JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2) + '\n')
// The train moves between what stands behind it and what stands before it, so the scene is saved in two parts.
const cars = render(art.Train, { level: 'N5' })
const [back, front, ...rest] = render(art.Station, { level: 'N5' }).split(`<g class="train"><g transform="translate(770 232)">${cars}</g></g>`)
if (!front || rest.length) throw new Error('The train is not where this script expects it')
save('station-back', both([0, 0, 1200, 520], back))
save('station-front', both([0, 0, 1200, 520], front))
for (const level of ['N5', 'N4', 'N3']) save('train-' + level, both([-4, -4, 438, 212], render(art.Train, { level }), level))
// Widgets refuse large images, so each size has its own small scene, made for the bottom right of the widget.
for (const level of ['N5', 'N4', 'N3']) {
  save('widget-small-' + level, both([640, 40, 440, 440, 170], render(art.Station, { level }), level), { 'preserves-vector-representation': false })
  save('widget-medium-' + level, both([180, 40, 942, 440, 364], render(art.Station, { level }), level), { 'preserves-vector-representation': false })
}
save('cat', [file([-4, 0, 84, 64], render(art.Cat))])
for (const [, name] of source.slice(0, source.indexOf('export type IconName')).matchAll(/^ {2}(\w+): '/gm)) {
  save('icon-' + name, [file([0, 0, 24, 24], render(art.Icon, { name }),
    ' fill="none" stroke="#000" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"')], { 'template-rendering-intent': 'template' })
}
