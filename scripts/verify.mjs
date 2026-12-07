#!/usr/bin/env node
/**
 * Release checks for dsh-drink: run locally (`npm run verify`) and in CI before
 * anything is published. Plain Node, no dependencies.
 */
import { readFileSync, statSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')
const size = (rel) => statSync(join(root, rel)).size

let failures = 0
function check(name, condition, detail) {
  if (!condition) failures += 1
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : `  ${detail}`}`)
}

const pkg = JSON.parse(read('package.json'))

check('package name is publishable', /^(@[a-z0-9-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(pkg.name), pkg.name)
check('package is not private', pkg.private !== true)
check('version is semver', /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(pkg.version), pkg.version)
check('license declared', typeof pkg.license === 'string' && existsSync(join(root, 'LICENSE')))
check('repository declared', Boolean(pkg.repository?.url))
check('bundle patch declared', pkg.dsh?.bundle?.patch === './cordis.patch.yml')
check('client platform is web', pkg.dsh?.client?.platform === 'web')
check('manifestVersion declared', pkg.dsh?.manifestVersion === 1)
check('icon export declared', Boolean(pkg.exports?.['./icon']))
check('client export declared', pkg.exports?.['./client'] === './client.js')
check('locale export declared', Boolean(pkg.exports?.['./locale/*.json']))

for (const rel of ['index.js', 'briefs.js', 'reader.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'assets/whale-girl.png', 'locale/en.json', 'locale/zh.json']) {
  check(`exists ${rel}`, existsSync(join(root, rel)))
}

// Every runtime file must be inside the published `files` list.
const files = pkg.files ?? []
const covered = (rel) =>
  files.some((entry) => entry === rel
    || rel.startsWith(`${entry}/`)
    || (entry.includes('*') && new RegExp(`^${entry.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]+')}$`).test(rel)))
for (const rel of ['index.js', 'briefs.js', 'reader.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'docs/preview.svg', 'assets/whale-girl.png', 'locale/en.json', 'locale/zh.json']) {
  check(`listed in files: ${rel}`, covered(rel))
}

for (const rel of ['index.js', 'briefs.js', 'reader.js', 'client.js']) {
  const result = spawnSync(process.execPath, ['--check', join(root, rel)], { encoding: 'utf8' })
  check(`syntax ${rel}`, result.status === 0, (result.stderr || '').trim().split('\n')[0])
}

const client = read('client.js')
const host = read('index.js')
const briefs = read('briefs.js')
const reader = read('reader.js')

const moduleId = /__ModuleLoader__\.load\(\{\s*id:\s*'([^']+)'/.exec(client)?.[1]
check('client module id matches package name', moduleId === pkg.name, moduleId)

const routePattern = /'(\/_dsh-local\/[^']+)'/
check('client and host agree on the route', routePattern.exec(client)?.[1] === routePattern.exec(host)?.[1], routePattern.exec(host)?.[1])

check('mascot bubble has no old title', !client.includes('鲸鱼妹喝水提醒') && !client.includes('Whale-girl water reminder') && !client.includes("t('title')"))
check('mascot layers exist', ['.wwr-stage{', '.wwr-idle{', 'wwr-swim', 'wwr-tickle', 'wwr-pop'].every((token) => client.includes(token)))
check('mascot motion respects reduced motion', /prefers-reduced-motion:reduce\)\{[^}]*\.wwr-avatar--press/.test(client))
check('mascot pointer tracking stays render-free', client.includes("style.setProperty('--wwr-look-x'") && client.includes("addEventListener('pointermove'"))
check('news headline renders as a safe link', client.includes("className: 'wwr-link'")
  && client.includes("rel: 'noreferrer noopener'")
  && client.includes('onLinkClick')
  && briefs.includes('safeLink'))
check('article reading stays on the Host', host.includes("params.has('read')")
  && host.includes('createReader')
  && reader.includes('readTarget')
  && client.includes("searchParams.set('read', href)"))
check('article card copies the link instead of launching a browser', client.includes('copyLink')
  && client.includes('复制链接')
  && !client.includes('openInBrowser')
  && !host.includes('params.has(\'open\')'))
const cssStart = client.indexOf('const CSS = `')
const css = cssStart === -1 ? '' : client.slice(cssStart, client.indexOf('`;', cssStart))
const openBraces = (css.match(/\{/g) ?? []).length
const closeBraces = (css.match(/\}/g) ?? []).length
check('widget css braces balance', css !== '' && openBraces === closeBraces, `${openBraces}/${closeBraces}`)
const declaredKeyframes = new Set([...css.matchAll(/@keyframes\s+([a-z-]+)/g)].map((match) => match[1]))
const usedAnimations = [...css.matchAll(/animation:\s*([a-z-]+)/g)].map((match) => match[1]).filter((name) => name !== 'none')
const missingKeyframes = usedAnimations.filter((name) => !declaredKeyframes.has(name))
check('every css animation has keyframes', missingKeyframes.length === 0, missingKeyframes.join(', '))
check('no inlining placeholder left', !client.includes('__WHALE_GIRL_DATA_URL__'))
check('no probe leftovers', !/reportDiag|probe|selftest/.test(client + host))
check('art inlined as a data URL', /data:image\/png;base64,[A-Za-z0-9+/=]{1000,}/.test(client))
check('icon under 256 KiB', size('icon.svg') < 256 * 1024, `${size('icon.svg')} bytes`)
check('detail image under 5 MiB', size('docs/preview.svg') < 5 * 1024 * 1024, `${size('docs/preview.svg')} bytes`)

for (const rel of ['locale/en.json', 'locale/zh.json']) {
  const meta = JSON.parse(read(rel)).meta ?? {}
  check(`meta complete ${rel}`, Boolean(meta.title && meta.description && meta.detail))
  if (meta.detail) check(`detail doc exists ${rel}`, existsSync(join(root, meta.detail)), meta.detail)
}

const zhDetail = read('docs/DETAIL.zh.md').trim()
check('zh detail is exactly one image', /^!\[[^\]]+\]\(preview\.svg\)$/.test(zhDetail))
const enDetail = read('docs/DETAIL.md').trim()
check('en detail is exactly one image', /^!\[[^\]]+\]\(preview\.svg\)$/.test(enDetail))

console.log(failures === 0 ? '\nALL RELEASE CHECKS PASSED' : `\n${failures} RELEASE CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
