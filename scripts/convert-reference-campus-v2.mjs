#!/usr/bin/env node
/**
 * 可复现的参考数据转换脚本：registered-campus-v2 → 主项目 FeatureCollection。
 *
 * 用法：
 *   node scripts/convert-reference-campus-v2.mjs
 *     （读取仓库内 src/data/campus/reference-v2/source/ 快照，打印转换摘要）
 *   node scripts/convert-reference-campus-v2.mjs --source E:/workspace/worldweave/src/data/registered-campus-v2
 *     （直接读取 demo 分支检出目录，用于核对上游数据）
 *   node scripts/convert-reference-campus-v2.mjs --out docs/validation/reference-campus-v2/converted-feature-collection.json
 *     （额外写出转换结果快照）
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
    console.log('用法：node scripts/convert-reference-campus-v2.mjs [--source <registered-campus-v2 目录>] [--out <输出 json>]')
    return
  }
  const sourceDir = path.resolve(options.source || path.join(repoRoot, 'src/data/campus/reference-v2/source'))
  const buildings = await readFirstExisting(sourceDir, ['named-building-footprints-2026-v2.json', 'named-building-footprints-2026-v2.geojson'])
  const context = await readFirstExisting(sourceDir, ['map-context-2026-v2.json'])
  const collection = convertReferenceCampusV2({
    buildingsGeoJSON: buildings.data,
    mapContext: context.data,
  })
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
