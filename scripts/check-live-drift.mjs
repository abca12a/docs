import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cnOnlyFlag = process.argv.includes('--cn-only')
const allLangsFlag = process.argv.includes('--all')

const PRICING_URL = 'https://api-direct.dimilinks.com/api/pricing'
const STATUS_URL = 'https://api-direct.dimilinks.com/api/status'

const readJson = (relPath) => JSON.parse(readFileSync(resolve(root, relPath), 'utf8'))

function collectPages(node, insidePages = false) {
  if (typeof node === 'string') return insidePages ? [node] : []
  if (Array.isArray(node)) return node.flatMap((entry) => collectPages(entry, insidePages))
  if (!node || typeof node !== 'object') return []
  return Object.entries(node).flatMap(([key, value]) => collectPages(value, key === 'pages'))
}

const modelPattern = /\b(?:(?:gpt|grok|deepseek|kimi|glm|minimax|MiniMax|video|gemini|nano-banana|seedance|wan|happywan|doubao)-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*|claude-(?:fable|haiku|opus|sonnet)-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*|qwen[0-9]+(?:\.[0-9]+)*(?:-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)?)\b/g
const explicitModelPattern = /(?:["']model["']|\bmodel|default_model)\s*(?::|=)\s*["']([^"']+)["']/g

function extractCodeBlockModels(content) {
  const models = new Set()
  const fenceMatches = [...content.matchAll(/```[^\n]*\n([\s\S]*?)```/g)]
  const targetText = (fenceMatches.map((m) => m[1]).join('\n') + '\n' + content).replace(/https?:\/\/[^\s)"'`]+/g, ' ')
  for (const match of targetText.matchAll(modelPattern)) {
    const token = match[0]
    if (/^(?:gpt-image-2\.5|gpt-image-2\.6|gpt-image-2\.5-ext|gpt-image-2\.6-ext|gemini-4|gemini-3\.8|gemini-cli|claude-5|claude-code|gpt-6|gpt-6\.3|gpt-6\.2|gpt-5\.6|wan-3\.0|seedance-2\.0|seedance-2\.5)$/i.test(token)) {
      continue
    }
    models.add(token)
  }
  for (const match of content.matchAll(explicitModelPattern)) {
    const val = match[1].trim()
    if (!val || val.includes('{') || val.includes('*') || val.includes('<')) continue
    models.add(val)
  }
  return models
}

function normalizeResolutionOptions(opts) {
  return [...(opts ?? [])]
    .map((o) => ({
      resolution: String(o.resolution ?? ''),
      quality: String(o.quality ?? ''),
      model_price: Number(o.model_price ?? 0),
    }))
    .sort((a, b) => `${a.resolution}:${a.quality}`.localeCompare(`${b.resolution}:${b.quality}`))
}

function normalizeOptionalNumber(value) {
  if (value === undefined || value === null || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function formatOptionalNumber(value) {
  return value === null ? 'unset' : String(value)
}

async function fetchJson(url, maxAttempts = 3) {
  let lastErr
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'dimilinks-docs-drift-check/1.0' },
      })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url}`)
      }
      return await res.json()
    } catch (err) {
      lastErr = err
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 500))
      }
    }
  }
  throw lastErr
}

async function main() {
  const diffs = []
  const docsConfig = readJson('docs.json')
  const snapshot = readJson('data/supported-models.json')

  const [livePricing, liveStatus] = await Promise.all([
    fetchJson(PRICING_URL),
    fetchJson(STATUS_URL),
  ])

  // 1. Check /api/status core gateway URL & docs link
  const statusData = liveStatus.data ?? liveStatus
  const primaryApiUrl = statusData.api_info?.[0]?.url
  if (primaryApiUrl && primaryApiUrl !== 'https://api-direct.dimilinks.com/v1') {
    diffs.push(`[status] Primary API URL changed: expected https://api-direct.dimilinks.com/v1, live is ${primaryApiUrl}`)
  }
  if (statusData.docs_link && statusData.docs_link !== 'https://docs.dimilinks.com') {
    diffs.push(`[status] docs_link changed: expected https://docs.dimilinks.com, live is ${statusData.docs_link}`)
  }

  // 2. Check live model list vs data/supported-models.json
  const liveModelsMap = new Map((livePricing.data ?? []).map((m) => [m.model_name, m]))
  const snapshotModelsSet = new Set(snapshot.models ?? [])

  for (const liveName of liveModelsMap.keys()) {
    if (!snapshotModelsSet.has(liveName)) {
      diffs.push(`[models] New live model missing from data/supported-models.json: ${liveName}`)
    }
  }
  for (const snapName of snapshotModelsSet) {
    if (!liveModelsMap.has(snapName)) {
      diffs.push(`[models] Retired model still in data/supported-models.json: ${snapName}`)
    }
  }

  // 3. Check all 9 groups & group_ratio
  const liveRatios = livePricing.group_ratio ?? {}
  const snapRatios = snapshot.group_ratio ?? {}
  const allGroups = new Set([...Object.keys(liveRatios), ...Object.keys(snapRatios)])
  for (const group of allGroups) {
    if (!(group in liveRatios)) {
      diffs.push(`[groups] Group removed from live /api/pricing: "${group}"`)
    } else if (!(group in snapRatios)) {
      diffs.push(`[groups] New live group missing from snapshot: "${group}" (ratio=${liveRatios[group]})`)
    } else if (Number(liveRatios[group]) !== Number(snapRatios[group])) {
      diffs.push(`[groups] Group ratio drifted for "${group}": snapshot=${snapRatios[group]}, live=${liveRatios[group]}`)
    }
  }

  const liveAuto = JSON.stringify([...(livePricing.auto_groups ?? [])].sort())
  const snapAuto = JSON.stringify([...(snapshot.auto_groups ?? [])].sort())
  if (liveAuto !== snapAuto) {
    diffs.push(`[groups] auto_groups drifted: snapshot=${snapAuto}, live=${liveAuto}`)
  }

  // 4. Check image pricing (resolution_options, quality, reference_image_price) & video billing
  const snapDetailsMap = new Map((snapshot.model_details ?? []).map((m) => [m.model_name, m]))
  for (const [modelName, liveModel] of liveModelsMap) {
    const snapModel = snapDetailsMap.get(modelName)
    if (!snapModel) continue

    const isImage = (liveModel.enable_groups ?? []).includes('生图') || Array.isArray(liveModel.resolution_options)
    const isVideo = (liveModel.enable_groups ?? []).some((g) => g.includes('Seedance') || g.includes('Wan'))

    if (isImage) {
      const liveRes = JSON.stringify(normalizeResolutionOptions(liveModel.resolution_options))
      const snapRes = JSON.stringify(normalizeResolutionOptions(snapModel.resolution_options))
      if (liveRes !== snapRes) {
        diffs.push(`[image-pricing] resolution_options/quality drifted for ${modelName}`)
      }
      const liveRefPrice = Number(liveModel.reference_image_price ?? 0)
      const snapRefPrice = Number(snapModel.reference_image_price ?? 0)
      if (liveRefPrice !== snapRefPrice) {
        diffs.push(`[image-pricing] reference_image_price drifted for ${modelName}: snapshot=${snapRefPrice}, live=${liveRefPrice}`)
      }
    }

    if (isVideo) {
      if (Number(liveModel.quota_type) !== Number(snapModel.quota_type)) {
        diffs.push(`[video-pricing] quota_type drifted for ${modelName}: snapshot=${snapModel.quota_type}, live=${liveModel.quota_type}`)
      }
      if (Number(liveModel.model_price ?? 0) !== Number(snapModel.model_price ?? 0)) {
        diffs.push(`[video-pricing] model_price drifted for ${modelName}: snapshot=${snapModel.model_price}, live=${liveModel.model_price}`)
      }
      if (String(liveModel.billing_expr ?? '') !== String(snapModel.billing_expr ?? '')) {
        diffs.push(`[video-pricing] billing_expr drifted for ${modelName}: snapshot="${snapModel.billing_expr ?? ''}", live="${liveModel.billing_expr ?? ''}"`)
      }
    }

    if (!isImage && !isVideo) {
      const isPerCall = Number(liveModel.quota_type ?? 0) === 1
      if (Number(liveModel.model_ratio ?? 0) !== Number(snapModel.model_ratio ?? 0)) {
        diffs.push(`[text-pricing] model_ratio drifted for ${modelName}: snapshot=${snapModel.model_ratio}, live=${liveModel.model_ratio}`)
      }
      if (Number(liveModel.completion_ratio ?? 0) !== Number(snapModel.completion_ratio ?? 0)) {
        diffs.push(`[text-pricing] completion_ratio drifted for ${modelName}: snapshot=${snapModel.completion_ratio}, live=${liveModel.completion_ratio}`)
      }
      if (String(liveModel.billing_expr ?? '') !== String(snapModel.billing_expr ?? '')) {
        diffs.push(`[text-pricing] billing_expr drifted for ${modelName}: snapshot="${snapModel.billing_expr ?? ''}", live="${liveModel.billing_expr ?? ''}"`)
      }

      const liveCacheRatio = normalizeOptionalNumber(liveModel.cache_ratio)
      const snapCacheRatio = normalizeOptionalNumber(snapModel.cache_ratio)
      if ((!isPerCall || liveCacheRatio !== null || snapCacheRatio !== null) && liveCacheRatio !== snapCacheRatio) {
        diffs.push(
          `[text-pricing] cache_ratio drifted for ${modelName}: snapshot=${formatOptionalNumber(snapCacheRatio)}, live=${formatOptionalNumber(liveCacheRatio)}`,
        )
      }

      const liveCreateCacheRatio = normalizeOptionalNumber(liveModel.create_cache_ratio)
      const snapCreateCacheRatio = normalizeOptionalNumber(snapModel.create_cache_ratio)
      if ((!isPerCall || liveCreateCacheRatio !== null || snapCreateCacheRatio !== null) && liveCreateCacheRatio !== snapCreateCacheRatio) {
        diffs.push(
          `[text-pricing] create_cache_ratio drifted for ${modelName}: snapshot=${formatOptionalNumber(snapCreateCacheRatio)}, live=${formatOptionalNumber(liveCreateCacheRatio)}`,
        )
      }

      if (snapModel.context_length !== undefined) {
        const liveContextLength = normalizeOptionalNumber(liveModel.context_length)
        const snapContextLength = normalizeOptionalNumber(snapModel.context_length)
        if (liveContextLength !== snapContextLength) {
          diffs.push(
            `[text-pricing] context_length drifted for ${modelName}: snapshot=${formatOptionalNumber(snapContextLength)}, live=${formatOptionalNumber(liveContextLength)}`,
          )
        }
      }
    }
  }

  // 5. Check models referenced in MDX pages & OpenAPI against live /api/pricing
  const langEntries = docsConfig.navigation?.languages ?? []
  const byLang = new Map(langEntries.map((entry) => [entry.language, collectPages(entry)]))
  const cnCanonical = (byLang.get('cn') ?? []).join('|')
  const enAligned = (byLang.get('en') ?? []).map((p) => p.replace(/^en\//, '')).join('|') === cnCanonical
  const jpAligned = (byLang.get('jp') ?? []).map((p) => p.replace(/^jp\//, '')).join('|') === cnCanonical

  const langsToCheck = ['cn']
  if (!cnOnlyFlag && (allLangsFlag || enAligned)) langsToCheck.push('en')
  if (!cnOnlyFlag && (allLangsFlag || jpAligned)) langsToCheck.push('jp')

  let scannedMdxCount = 0
  for (const lang of langsToCheck) {
    for (const page of byLang.get(lang) ?? []) {
      const rel = `${page}.mdx`
      const full = resolve(root, rel)
      if (!existsSync(full)) continue
      scannedMdxCount++
      const content = readFileSync(full, 'utf8')
      for (const model of extractCodeBlockModels(content)) {
        if (!liveModelsMap.has(model)) {
          diffs.push(`[mdx-model] ${rel} references model not present in live /api/pricing: ${model}`)
        }
      }
    }
  }

  const openApiText = readFileSync(resolve(root, 'api-reference/openapi.json'), 'utf8')
  for (const model of extractCodeBlockModels(openApiText)) {
    if (!liveModelsMap.has(model)) {
      diffs.push(`[openapi-model] api-reference/openapi.json references model not present in live /api/pricing: ${model}`)
    }
  }

  if (diffs.length > 0) {
    console.error(`Live drift detected (${diffs.length} issue(s)):`)
    for (const d of diffs) console.error(`  - ${d}`)
    process.exit(1)
  }

  console.log(
    `Live drift check passed: ${liveModelsMap.size} live models, ${Object.keys(liveRatios).length} groups, ${scannedMdxCount} MDX pages checked (languages: ${langsToCheck.join(', ')}).`,
  )
  if (!cnOnlyFlag && (!enAligned || !jpAligned) && !allLangsFlag) {
    console.log('Note: en/jp navigation not yet aligned with cn; they will be automatically included once localized navigation matches cn.')
  }
}

main().catch((err) => {
  console.error('Failed to run live drift check:', err)
  process.exit(1)
})
