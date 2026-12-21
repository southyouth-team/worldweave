// 参考底景建筑建模提示词（纯逻辑，供引擎预转换模型与前端 AI 优化/重做共用）。
// 仅读取底景几何与只读参考信息，不修改 FeatureCollection；配色提示取自 referenceCampusPalette（校园 Demo）。
import { REFERENCE_CAMPUS_PALETTE } from './referenceCampusPalette.js'

const PROMPT_COLORS = REFERENCE_CAMPUS_PALETTE

function formatNumber(value, digits = 1) {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  const fixed = number.toFixed(digits)
  return fixed.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1')
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function truncateText(value, max = 240) {
  const text = clean(value)
  return text.length > max ? text.slice(0, max) + '…' : text
}

/** 由底景建筑信息构造基础建模提示（未附加 footprint 约束）。 */
export function buildReferenceFeatureBasePrompt(geometry = {}) {
  const info = geometry?.featureInfo || {}
  const name = clean(info.name) || clean(geometry?.name) || '校园建筑'
  const typeLabel = clean(info.typeLabel) || '建筑'
  const kind = clean(info.kind)
  const description = clean(info.description)
  const metrics = info.metrics || {}
  const heightM = Number.isFinite(Number(metrics.heightM))
    ? Number(metrics.heightM)
    : Number(geometry?.size?.wallHeight) || Number(geometry?.size?.height) || null
  const floors = Number.isFinite(Number(metrics.floors))
    ? Number(metrics.floors)
    : (Number.isFinite(Number(geometry?.size?.floors)) ? Number(geometry.size.floors) : null)
  const width = Number(geometry?.size?.width)
  const depth = Number(geometry?.size?.depth)
  const areaM2 = Number.isFinite(Number(metrics.areaM2)) ? Number(metrics.areaM2) : null
  const isGate = info.isGateStructure === true
  const featureType = clean(info.featureType)
  const objectType = clean(info.objectType)
  const footprintLine = width > 0 && depth > 0
    ? '参考占地：宽约 ' + formatNumber(width, 2) + ' m × 深约 ' + formatNumber(depth, 2) + ' m' + (areaM2 ? '，占地约 ' + formatNumber(areaM2, 0) + ' m²' : '')
    : (areaM2 ? '参考占地：约 ' + formatNumber(areaM2, 0) + ' m²' : '')

  if (featureType === 'road') {
    const lines = [
      '请为 Worldweave 参考校园底景中的道路生成/重做一个可独立编辑的 Three.js 程序化模型。',
      '道路资料（只读参考数据，非测绘）：',
      '- 名称：' + name,
      '- 类型：' + (typeLabel || '道路') + (kind ? '（kind：' + kind + '）' : ''),
      '- 参考宽度：约 ' + formatNumber(metrics.widthM || metrics.roadWidthM || 6, 2) + ' m',
      footprintLine ? '- ' + footprintLine : '',
      description ? '- 描述：' + description : '',
      '建模要求：',
      '1. 只生成贴地道路带状体（路面 + 路缘，可含路面标线），底面落在 y=0，不生成地面/建筑/树木/相机/灯光。',
      '2. 保持校园 Demo 道路配色（arterial ' + PROMPT_COLORS.roads.arterial + ' / main ' + PROMPT_COLORS.roads.main
        + ' / road ' + PROMPT_COLORS.roads.road + ' / path ' + PROMPT_COLORS.roads.path + ' / timber ' + PROMPT_COLORS.roads.timber
        + '，路缘 ' + PROMPT_COLORS.roads.curb + '；桥面 ' + PROMPT_COLORS.bridge.surface + ' / 桥缘 ' + PROMPT_COLORS.bridge.curb + '）与低多边形风格。',
      '3. 自包含 ES 模块，导出 createModel(THREE, params = {})、modelParameters、modelParts、modelCapabilityManifest、environmentBindings；部件带 componentId 与 collisionPolicy=none。',
      '4. 根节点 userData 保留 proceduralRoad（version 4 端点）与 builtinAssetRef（category: road），便于继续使用道路端点/断点编辑。',
    ].filter(Boolean)
    return lines.join('\n')
  }
  if (featureType === 'water' || featureType === 'green' || featureType === 'sports' || featureType === 'plaza' || objectType === 'tree') {
    const isTree = objectType === 'tree' || featureType === 'tree'
    const areaLabel = featureType === 'water' ? '水体' : featureType === 'sports' ? '运动场' : featureType === 'plaza' ? '广场' : featureType === 'green' ? '绿地' : '树木'
    const lines = [
      '请为 Worldweave 参考校园底景中的' + areaLabel + '生成/重做一个可独立编辑的 Three.js 程序化模型。',
      '要素资料（只读参考数据，非测绘）：',
      '- 名称：' + name,
      '- 类型：' + (typeLabel || areaLabel) + (kind ? '（kind：' + kind + '）' : ''),
      footprintLine ? '- ' + footprintLine : '',
      truncateText(description) ? '- 描述：' + truncateText(description) : '',
      '建模要求：',
      isTree
        ? '1. 生成真实米制尺度的树木（树干 + 多层树冠），原点在树干底部地面中心，底面落在 y=0；树干部件 required 并提供 Box 碰撞声明，树冠 collisionPolicy=none。'
        : '1. 严格贴合给定占地区域多边形，水平平铺于 y≈0，不生成周边环境、建筑、树木、相机或灯光。',
      isTree
        ? '2. 保持校园 Demo 树色（树干 ' + PROMPT_COLORS.trees.trunk + '，树冠按树型取色：阔叶 '
          + PROMPT_COLORS.trees.palette.b.join('/') + '；常绿 ' + PROMPT_COLORS.trees.palette.e.join('/')
          + '；花树 ' + PROMPT_COLORS.trees.palette.f.join('/') + '）与低多边形块面风格。'
        : '2. 保持校园 Demo 配色与低多边形块面风格' + (featureType === 'water'
          ? '（水体 ' + PROMPT_COLORS.water.surface + ' / 岸线 ' + PROMPT_COLORS.water.shore + ' / 水纹 ' + PROMPT_COLORS.water.ripple + '）'
          : '') + '。',
      '3. 自包含 ES 模块，导出 createModel(THREE, params = {})、modelParameters、modelParts、modelCapabilityManifest、environmentBindings；每个部件带稳定 componentId 与 collisionPolicy。',
      featureType === 'water'
        ? '4. 水体建议包含湖床/岸线、水面与水纹部件，并在 manifest.capabilities.spatial.polygonColliders 保留占地区域多边形碰撞。'
        : '4. 提供可继续编辑的参数（颜色、尺寸/比例等），便于模型编辑器参数调整与继续 AI 修改。',
    ].filter(Boolean)
    return lines.join('\n')
  }

  const lines = [
    '请为 Worldweave 参考校园底景中的建筑生成一个可独立编辑的 Three.js 程序化建筑模型，用于替换原底景建筑，并能在模型编辑器中继续做 AI 优化与参数/部件编辑。',
    '建筑资料（来自只读参考校园数据，非测绘成果）：',
    '- 名称：' + name,
    '- 类型：' + typeLabel + (kind ? '（kind：' + kind + '）' : ''),
  ]
  if (description) lines.push('- 描述：' + description)
  if (heightM > 0) lines.push('- 参考高度：约 ' + formatNumber(heightM, 2) + ' m' + (floors > 0 ? '（约 ' + formatNumber(floors, 0) + ' 层）' : ''))
  else if (floors > 0) lines.push('- 参考层数：约 ' + formatNumber(floors, 0) + ' 层')
  if (width > 0 && depth > 0) {
    lines.push('- 参考占地：宽约 ' + formatNumber(width, 2) + ' m × 深约 ' + formatNumber(depth, 2) + ' m'
      + (areaM2 ? '，占地约 ' + formatNumber(areaM2, 0) + ' m²' : ''))
  } else if (areaM2) {
    lines.push('- 参考占地：约 ' + formatNumber(areaM2, 0) + ' m²')
  }
  if (isGate) lines.push('- 该建筑为校园校门/门楼体块，应表现为低矮、横向展开的门楼结构。')
  lines.push(
    '建模要求：',
    '1. 建筑底面严格贴合给定的占地区域多边形，不超出轮廓；原点位于建筑底面地面中心，底面落在 y=0，朝向与轮廓坐标一致。',
    '2. 模型只包含建筑本体：封闭有体积的墙体、屋顶/檐口、立面门窗、入口门与雨棚（可选台阶）；不要生成地面、道路、树木、天空、相机、灯光或周边环境。',
    '3. 保持校园 Demo 配色与低多边形块面风格：浅米/浅灰/浅蓝灰/浅桃墙面（图书馆 ' + PROMPT_COLORS.building.library.wall
      + '、文化建筑 ' + PROMPT_COLORS.building.culture.wall + '、校门 ' + PROMPT_COLORS.building.gate.wall
      + '），屋顶 ' + PROMPT_COLORS.building.defaultRoof + '（图书馆 ' + PROMPT_COLORS.building.library.roof
      + '、文化建筑 ' + PROMPT_COLORS.building.culture.roof + '、校门 ' + PROMPT_COLORS.building.gate.roof
      + '），窗玻璃 ' + PROMPT_COLORS.building.details.window + '、浅色线脚 ' + PROMPT_COLORS.building.details.trim + '；不依赖外部图片贴图。',
    '4. 输出完整自包含 ES 模块，导出 createModel(THREE, params = {})、modelParameters、modelParts、modelCapabilityManifest、environmentBindings。每个有意义的部件组设置稳定 userData.componentId 与 collisionPolicy（required 或 none）；结构墙体拆分为盒碰撞体声明，保证碰撞完整性检查通过。',
    '5. 提供可继续编辑的参数（如墙体/屋顶/玻璃颜色、层数、高度比例、窗户密度）与清晰部件分组，便于后续 AI 对话修改、参数编辑和存入资产库。',
  )
  return lines.join('\n')
}
