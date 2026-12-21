import { describe, expect, it } from 'vitest'
import { buildCampusFeatureInfoIndex, createCampusFeatureInfo } from './campusFeatureInfo.js'
import { getReferenceCampusV2FeatureCollection } from '../../../data/campus/reference-v2/referenceCampusV2.js'

describe('参考底景要素选中信息索引', () => {
  const collection = getReferenceCampusV2FeatureCollection()
  const index = buildCampusFeatureInfoIndex(collection)

  it('从 FeatureCollection 提取名称、类型/kind、featureId、置信度与描述', () => {
    const building = index.get('bld-museum')
    expect(building).toMatchObject({
      featureId: 'bld-museum',
      name: '中国工艺美术大师博物馆',
      featureType: 'building',
      objectType: 'building',
      kind: 'culture',
      typeLabel: '建筑',
      confidence: 'low',
      referenceData: true,
      surveyed: false,
      isGateStructure: false,
    })
    expect(building.description).toContain('博物馆楼组')
    expect(building.metrics).toMatchObject({ areaM2: 2100, heightM: 16, floors: 2 })

    const gate = index.get('bld-south-gate')
    expect(gate.typeLabel).toBe('建筑（校门）')
    expect(gate.kind).toBe('gate')
    expect(gate.isGateStructure).toBe(true)

    const bridge = index.get('bridge-jingming')
    expect(bridge).toMatchObject({
      featureType: 'road',
      kind: 'stone-bridge',
      typeLabel: '道路（桥）',
      confidence: 'high',
      isBridge: true,
    })
    expect(bridge.metrics).toMatchObject({ widthM: 14, lengthM: 102 })

    expect(index.get('water-moon-lake')).toMatchObject({
      name: '望月湖',
      featureType: 'water',
      kind: 'lake',
      typeLabel: '水体',
      confidence: 'medium',
      sourceConfidence: 'medium-high',
    })
    expect(index.get('green-lake-island')).toMatchObject({
      featureType: 'green',
      kind: 'island',
      typeLabel: '绿地',
    })
    expect(index.get('bld-stadium')).toMatchObject({
      featureType: 'sports',
      kind: 'sports-field',
      typeLabel: '运动场',
    })
    expect(index.get('bld-shiji-plaza')).toMatchObject({
      featureType: 'plaza',
      kind: 'plaza',
      typeLabel: '广场',
    })
    expect(index.get('tree-0800')).toMatchObject({
      featureType: 'object',
      objectType: 'tree',
      kind: 'tree',
      typeLabel: '树木 · 阔叶树',
      confidence: 'medium',
    })
    expect(index.get('tree-0800').metrics).toMatchObject({ crownRadiusM: 3.6, treeHeightM: 8.4 })
  })

  it('索引覆盖全部源要素，缺失字段保持 null 不臆造', () => {
    expect(index.size).toBe(collection.features.length)
    const info = createCampusFeatureInfo({
      id: 'custom-feature',
      type: 'Feature',
      properties: { featureType: 'plaza' },
      geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
    })
    expect(info).toMatchObject({
      featureId: 'custom-feature',
      name: 'custom-feature',
      featureType: 'plaza',
      kind: 'plaza',
      typeLabel: '广场',
      confidence: null,
      description: null,
      referenceData: false,
      surveyed: null,
      metrics: null,
    })
    expect(createCampusFeatureInfo({ type: 'Feature', properties: { featureType: 'plaza' } })).toBeNull()
    expect(createCampusFeatureInfo(null)).toBeNull()
  })
})
