import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cnOnly = process.argv.includes('--cn-only')
const readJson = (relPath) => JSON.parse(readFileSync(resolve(root, relPath), 'utf8'))

const config = readJson('docs.json')
const openApi = readJson('api-reference/openapi.json')
const snapshot = readJson('data/supported-models.json')

const languages = config.navigation?.languages
assert.ok(Array.isArray(languages), 'docs.json must define navigation.languages')
assert.deepEqual(
  languages.map(({ language }) => language),
  ['cn', 'en', 'jp'],
  'navigation.languages must be ordered as cn, en, jp',
)

function collectPages(node, insidePages = false) {
  if (typeof node === 'string') return insidePages ? [node] : []
  if (Array.isArray(node)) return node.flatMap((entry) => collectPages(entry, insidePages))
  if (!node || typeof node !== 'object') return []
  return Object.entries(node).flatMap(([key, value]) => collectPages(value, key === 'pages'))
}

function walkFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full))
    else out.push(full)
  }
  return out
}

const languagePages = new Map(
  languages.map((entry) => [entry.language, collectPages(entry)]),
)

const normalizePage = (language, page) => {
  const prefix = `${language}/`
  return page.startsWith(prefix) ? page.slice(prefix.length) : page
}

const canonicalPages = languagePages.get('cn').map((page) => normalizePage('cn', page))
assert.ok(canonicalPages.length > 0, 'cn navigation must contain at least one page')
assert.equal(
  new Set(canonicalPages).size,
  canonicalPages.length,
  'cn navigation must not contain duplicate page entries',
)

// 1. Validate OpenAPI servers & operations
assert.ok(Array.isArray(openApi.servers) && openApi.servers.length > 0, 'openapi.json must define servers')
assert.equal(
  openApi.servers[0].url,
  'https://api-direct.dimilinks.com',
  'openapi.json servers[0].url must be https://api-direct.dimilinks.com',
)
const openApiOps = new Set()
for (const [pathKey, pathItem] of Object.entries(openApi.paths ?? {})) {
  assert.ok(pathKey.startsWith('/'), `openapi.json path must start with /: ${pathKey}`)
  assert.ok(
    pathKey !== '/messages',
    'openapi.json must use /v1/messages instead of /messages',
  )
  assert.equal(
    pathItem.servers,
    undefined,
    `openapi.json path ${pathKey} must not override servers`,
  )
  for (const [method, op] of Object.entries(pathItem)) {
    if (!['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method.toLowerCase())) {
      continue
    }
    assert.equal(
      op.servers,
      undefined,
      `openapi.json operation ${method.toUpperCase()} ${pathKey} must not override servers`,
    )
    openApiOps.add(`${method.toUpperCase()} ${pathKey}`)
  }
}

// 2. Validate redirects in docs.json
const redirects = config.redirects ?? []
assert.ok(Array.isArray(redirects), 'docs.json redirects must be an array')
const seenRedirectSources = new Set()
for (const rule of redirects) {
  assert.ok(typeof rule.source === 'string' && rule.source.startsWith('/'), `Invalid redirect source: ${rule.source}`)
  assert.ok(typeof rule.destination === 'string' && rule.destination.startsWith('/'), `Invalid redirect destination: ${rule.destination}`)
  assert.notEqual(rule.source, rule.destination, `Self-loop redirect detected: ${rule.source}`)
  assert.ok(!seenRedirectSources.has(rule.source), `Duplicate redirect source: ${rule.source}`)
  seenRedirectSources.add(rule.source)
  const destRel = rule.destination === '/' ? 'index.mdx' : `${rule.destination.slice(1)}.mdx`
  assert.ok(
    existsSync(resolve(root, destRel)),
    `Redirect ${rule.source} points to missing page ${destRel}`,
  )
  const srcRel = rule.source === '/' ? 'index.mdx' : `${rule.source.slice(1)}.mdx`
  assert.ok(
    !existsSync(resolve(root, srcRel)),
    `Redirect source ${rule.source} collides with existing file ${srcRel}`,
  )
}
for (const rule of redirects) {
  assert.ok(
    !seenRedirectSources.has(rule.destination),
    `Chained redirect detected: ${rule.source} -> ${rule.destination}`,
  )
}

// 3. Public-safety forbidden terminology guard (patterns encoded via escapes)
const forbiddenPatterns = [
  { id: 'internal-routing-cn', re: /\u4e0a\u6e38/ },
  { id: 'internal-routing-en', re: /\bup\x73tream\b/i },
  { id: 'internal-routing-jp', re: /\u4e0a\u6d41/ },
  { id: 'internal-pool-owned', re: /\u81ea\u6709\u53f7\u6c60/ },
  { id: 'internal-pool-generic', re: /\u53f7\u6c60/ },
  { id: 'internal-channel-full', re: /\u6ee1\u8840\u6e20\u9053/ },
  { id: 'internal-image-pool', re: /\u56fe\u7247\u6c60/ },
  { id: 'internal-channel-group', re: /\u6e20\u9053\u5206\u7ec4/ },
  { id: 'internal-alias-cn', re: /-A`?\s*\u540e\u7f00/i },
  { id: 'internal-alias-en', re: /-A`?\s*suffix/i },
  { id: 'internal-workflow', re: /super\x70owers/i },
]

function assertNoForbiddenTerms(relPath, content) {
  for (const { id, re } of forbiddenPatterns) {
    assert.doesNotMatch(
      content,
      re,
      `${relPath} violates public terminology rule (${id})`,
    )
  }
}

// 4. Snapshot & allowed models
assert.equal(snapshot.source, 'https://api-direct.dimilinks.com/api/pricing')
assert.match(snapshot.verified_at, /^\d{4}-\d{2}-\d{2}$/)
assert.ok(Array.isArray(snapshot.models) && snapshot.models.length > 0, 'supported-models.json must list models')

const allowedModels = new Set(snapshot.models)
const modelPattern = /\b(?:(?:gpt|grok|deepseek|kimi|glm|minimax|MiniMax|video|gemini|nano-banana|seedance|wan|happywan|doubao)-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*|claude-(?:fable|haiku|opus|sonnet)-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*|qwen[0-9]+(?:\.[0-9]+)*(?:-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)?)\b/g
const explicitModelPattern = /(?:["']model["']|\bmodel|default_model)\s*(?::|=)\s*["']([^"']+)["']/g

function referencedModels(content) {
  const found = new Set()
  const withoutUrls = content.replace(/https?:\/\/[^\s)"'`]+/g, ' ')
  for (const match of withoutUrls.matchAll(modelPattern)) {
    const token = match[0]
    // Ignore obvious non-model family names, tool slugs, or wildcard examples
    if (/^(?:gpt-image-2\.5|gpt-image-2\.6|gpt-image-2\.5-ext|gpt-image-2\.6-ext|gemini-4|gemini-3\.8|gemini-cli|claude-5|claude-code|gpt-6|gpt-6\.3|gpt-6\.2|gpt-5\.6|wan-3\.0|seedance-2\.0|seedance-2\.5)$/i.test(token)) {
      continue
    }
    found.add(token)
  }
  for (const match of content.matchAll(explicitModelPattern)) {
    const value = match[1].trim()
    if (!value || value.includes('{') || value.includes('*') || value.includes('<')) continue
    found.add(value)
  }
  return found
}

function structureSignature(content) {
  return content.replace(/\r\n/g, '\n').split('\n').flatMap((line) => {
    if (/^### /.test(line)) return ['H3']
    if (/^## /.test(line)) return ['H2']
    if (/^```/.test(line)) return [`FENCE:${line.slice(3).trim()}`]
    if (/^\|.*\|$/.test(line)) return ['TABLE_ROW']
    if (/^- /.test(line)) return ['LIST_ITEM']
    if (/^\d+\. /.test(line)) return ['ORDERED_ITEM']
    const components = [...line.matchAll(/<(\/)?([A-Z][A-Za-z]*)\b/g)]
    return components.map((match) => `${match[1] ? 'CLOSE' : 'OPEN'}:${match[2]}`)
  })
}

const allowedChineseApiLiterals = [
  ...new Set([
    ...Object.keys(snapshot.group_ratio ?? {}),
    ...Object.values(snapshot.usable_group ?? {}),
  ].filter(Boolean)),
].sort((a, b) => b.length - a.length)

function stripAllowedChineseApiLiterals(content) {
  return allowedChineseApiLiterals.reduce(
    (text, literal) => text.replaceAll(literal, ''),
    content,
  )
}

function assertNoBareMdxSyntax(relPath, content) {
  const withoutFrontmatter = content.replace(/^---\n[\s\S]*?\n---\n?/, '')
  const withoutFences = withoutFrontmatter.replace(/```[\s\S]*?```/g, '')
  const withoutInlineCode = withoutFences.replace(/`[^`\n]+`/g, '')
  const withoutComments = withoutInlineCode.replace(/<!--[\s\S]*?-->/g, '')
  const withoutJsxComponents = withoutComments.replace(/<\/?[A-Z][A-Za-z0-9]*(?:\s+[^<>]*)?\/?>/g, '')

  const bareAngle = withoutJsxComponents.match(/<[a-zA-Z_][a-zA-Z0-9_-]*(?:\s[^<>]*)?>/)
  assert.equal(
    bareAngle,
    null,
    `${relPath} contains bare HTML/placeholder tag outside code spans: ${bareAngle?.[0]}`,
  )

  const bareBrace = withoutJsxComponents.match(/\{[^{}\n]+\}/)
  assert.equal(
    bareBrace,
    null,
    `${relPath} contains bare MDX expression outside code spans: ${bareBrace?.[0]}`,
  )
}

// 5. Validate pages per language
const targetLanguages = cnOnly ? ['cn'] : ['cn', 'en', 'jp']

for (const language of targetLanguages) {
  const pages = languagePages.get(language)
  if (!cnOnly) {
    assert.deepEqual(
      pages.map((page) => normalizePage(language, page)),
      canonicalPages,
      `${language} navigation must contain the exact same pages as cn`,
    )
  }

  for (const page of pages) {
    const relPath = `${page}.mdx`
    const fullPath = resolve(root, relPath)
    assert.ok(existsSync(fullPath), `Missing page: ${relPath}`)
    const content = readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n')

    assert.match(content, /^---\n[\s\S]*?^title:\s*".+"/m, `${relPath} must have a title`)
    assert.match(content, /^---\n[\s\S]*?^description:\s*".+"/m, `${relPath} must have a description`)
    assert.doesNotMatch(
      content,
      /\b(?:TODO|TBD)\b|placeholder|同中文|中文同様/i,
      `${relPath} must not contain unfinished content`,
    )

    assertNoForbiddenTerms(relPath, content)
    assertNoBareMdxSyntax(relPath, content)

    // Verify frontmatter openapi binding
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/)
    if (frontmatterMatch) {
      const openApiMatch = frontmatterMatch[1].match(/^openapi:\s*"([^"]+)"/m)
      if (openApiMatch) {
        const binding = openApiMatch[1].trim()
        assert.ok(
          openApiOps.has(binding),
          `${relPath} declares openapi "${binding}" which is not defined in api-reference/openapi.json`,
        )
      }
    }

    // Check referenced models
    for (const model of referencedModels(content)) {
      assert.ok(
        allowedModels.has(model),
        `${relPath} references unsupported or retired model: ${model}`,
      )
    }

    // Check internal links
    const allLinks = [...content.matchAll(/href="([^"]+)"|\]\(([^)\s#]+)(?:#[^)]*)?\)/g)]
      .map((match) => match[1] ?? match[2])
    const internalLinks = allLinks.filter((link) => !/^(?:https?:|mailto:|#)/.test(link))

    for (const link of internalLinks) {
      assert.ok(link.startsWith('/'), `${relPath} contains a relative internal link: ${link}`)
      const targetRel = link === '/' ? 'index.mdx' : `${link.slice(1)}.mdx`
      assert.ok(
        existsSync(resolve(root, targetRel)),
        `${relPath} links to a missing page: ${link}`,
      )
      if (language !== 'cn') {
        assert.ok(
          link.startsWith(`/${language}/`),
          `${relPath} contains an unlocalized internal link: ${link}`,
        )
      }
    }

    if (language !== 'cn') {
      const sourcePage = normalizePage(language, page)
      const sourceContent = readFileSync(resolve(root, `${sourcePage}.mdx`), 'utf8')
      assert.deepEqual(
        structureSignature(content),
        structureSignature(sourceContent),
        `${relPath} must preserve the ordered source structure of ${sourcePage}.mdx`,
      )
    }

    if (language === 'en') {
      assert.doesNotMatch(
        stripAllowedChineseApiLiterals(content),
        /\p{Script=Han}/u,
        `${relPath} contains untranslated Chinese text`,
      )
    }

    if (language === 'jp') {
      assert.doesNotMatch(
        stripAllowedChineseApiLiterals(content),
        /[这为个们后发还过门开关无从时块应则选调线级张处让务实据统见显图总权读变边并项进价满]/,
        `${relPath} contains likely untranslated Simplified Chinese text`,
      )
    }
  }
}

// 6. Check orphan MDX files
const navPageSet = new Set(
  targetLanguages.flatMap((lang) => languagePages.get(lang).map((p) => `${p}.mdx`)),
)
for (const fullFile of walkFiles(root)) {
  const rel = relative(root, fullFile).replace(/\\/g, '/')
  if (!rel.endsWith('.mdx')) continue
  if (cnOnly && (rel.startsWith('en/') || rel.startsWith('jp/'))) continue
  assert.ok(navPageSet.has(rel), `Orphan MDX page not registered in docs.json: ${rel}`)
}

// 7. Scan OpenAPI, snapshot, docs.json, and top-level docs for forbidden terms & models
const infraFiles = [
  'docs.json',
  'api-reference/openapi.json',
  'data/supported-models.json',
  'AGENTS.md',
  'CONTRIBUTING.md',
  'README.md',
  '.githooks/pre-push',
]
for (const rel of infraFiles) {
  if (!existsSync(resolve(root, rel))) continue
  assertNoForbiddenTerms(rel, readFileSync(resolve(root, rel), 'utf8'))
}

const openApiText = readFileSync(resolve(root, 'api-reference/openapi.json'), 'utf8')
for (const model of referencedModels(openApiText)) {
  assert.ok(
    allowedModels.has(model),
    `api-reference/openapi.json references unsupported model: ${model}`,
  )
}

if (!cnOnly) {
  for (const fullFile of walkFiles(root)) {
    const rel = relative(root, fullFile).replace(/\\/g, '/')
    if (rel === 'scripts/verify-docs.mjs') continue
    if (!/\.(?:mdx|md|json|yml|yaml|svg)$/i.test(rel)) continue
    assertNoForbiddenTerms(rel, readFileSync(fullFile, 'utf8'))
  }
}

const modeLabel = cnOnly ? 'cn-only' : `all ${targetLanguages.length} languages`
console.log(`Verified ${canonicalPages.length} canonical pages (${modeLabel}), ${openApiOps.size} OpenAPI ops, ${redirects.length} redirects, and ${allowedModels.size} models.`)
