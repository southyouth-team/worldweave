#!/usr/bin/env node
/**
 * 可复现的参考数据转换脚本：registered-campus-v2 → 主项目 FeatureCollection。
 *
 * 用法（真实源数据不入公开仓库，需本地私有目录提供）：
 *   node scripts/convert-reference-campus-v2.mjs --source <私有源数据目录>
 *     （读取私有目录中的 named-building-footprints-2026-v2.json + map-context-2026-v2.json）
 *   node scripts/convert-reference-campus-v2.mjs --source <dir> --out server/.private-data/reference-campus-v2.json
 *     （写出转换结果，供 server/scripts/seed-campus-reference.cjs 灌库）
 *   node scripts/convert-reference-campus-v2.mjs --source <dir> --legacy server/.private-data/legacy-campus-data.json --out ...
 *     （同时把旧版底图/台账真实数据挂到 metadata.legacyCampusData 一并入库）
 *   可选：--dataset-name <name>、--spawn-feature-id <featureId>
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { convertReferenceCampusV2 } from '../src/data/campus/reference-v2/convertReferenceCampusV2.js'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '..')

function parseArgs(argv) {
  const options = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--source') options.source = argv[++index]
    else if (arg === '--out') options.out = argv[++index]
    else if (arg === '--legacy') options.legacy = argv[++index]
    else if (arg === '--dataset-name') options.datasetName = argv[++index]
    else if (arg === '--spawn-feature-id') options.spawnFeatureId = argv[++index]
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error('未知参数：' + arg)
  }
  return options
}

async function readFirstExisting(baseDir, names) {
  for (const name of names) {
    const candidate = path.join(baseDir, name)
    try {
      return { path: candidate, data: JSON.parse(await readFile(candidate, 'utf8')) }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error(`读取 ${candidate} 失败：${error.message}`)
    }
  }
  throw new Error(`在 ${baseDir} 下找不到：${names.join(' 或 ')}`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log('用法：node scripts/convert-reference-campus-v2.mjs --source <私有源数据目录> [--out <输出 json>] [--legacy <旧版数据 json>] [--dataset-name <名称>] [--spawn-feature-id <要素 ID>]')
    return
  }
  const sourceDir = path.resolve(options.source || path.join(repoRoot, 'src/data/campus/reference-v2/source'))
  const buildings = await readFirstExisting(sourceDir, ['named-building-footprints-2026-v2.json', 'named-building-footprints-2026-v2.geojson'])
  const context = await readFirstExisting(sourceDir, ['map-context-2026-v2.json'])
  const collection = convertReferenceCampusV2({
    buildingsGeoJSON: buildings.data,
    mapContext: context.data,
    datasetName: options.datasetName,
    spawnFeatureId: options.spawnFeatureId,
  })
  if (options.legacy) {
    const legacyPath = path.resolve(options.legacy)
    collection.metadata.legacyCampusData = JSON.parse(await readFile(legacyPath, 'utf8'))
  }
  const summary = {
    sourceDir,
    buildingsSource: path.basename(buildings.path),
    mapContextSource: path.basename(context.path),
    counts: collection.metadata.counts,
    coordinateTransform: collection.metadata.coordinateTransform,
    accuracyNote: collection.metadata.accuracyNote,
  }
  console.log(JSON.stringify(summary, null, 2))
  if (options.out) {
    const outputPath = path.resolve(options.out)
    await mkdir(path.dirname(outputPath), { recursive: true })
    await writeFile(outputPath, JSON.stringify(collection, null, 2), 'utf8')
    console.log('已写出：' + outputPath)
  }
}

main().catch(error => {
  console.error(error?.message || error)
  process.exitCode = 1
})
