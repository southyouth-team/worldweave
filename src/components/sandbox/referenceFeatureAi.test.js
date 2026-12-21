import { describe, expect, it } from 'vitest'
import {
  buildReferenceFeatureBasePrompt,
  buildReferenceFeatureFootprintConstraint,
  buildReferenceFeatureOptimizeRequest,
  describeReferenceFeatureAiError,
} from './referenceFeatureAi.js'

function sampleGeometry() {
  return {
    featureId: 'bld-museum',
    name: '中国工艺美术大师博物馆',
    rotationY: 0,
    center: { x: 10, y: 0, z: 20 },
    footprintLocal: [
      { x: -20, z: -12 },
      { x: 20, z: -12 },
      { x: 20, z: 12 },
      { x: -20, z: 12 },
    ],
    size: { width: 40, depth: 24, height: 19, wallHeight: 16, floors: 2 },
    featureInfo: {
      featureId: 'bld-museum',
      name: '中国工艺美术大师博物馆',
      typeLabel: '建筑',
      kind: 'culture',
      description: '博物馆楼组，按卫星影像描迹。',
      isGateStructure: false,
      metrics: { areaM2: 2100, heightM: 16, floors: 2 },
    },
  }
}

describe('参考底景建筑 AI 优化/重做提示词', () => {
  it('根据建筑名称、kind、描述、高度、层数与占地尺寸构造提示词', () => {
    const prompt = buildReferenceFeatureBasePrompt(sampleGeometry())
    expect(prompt).toContain('中国工艺美术大师博物馆')
    expect(prompt).toContain('建筑（kind：culture）')
    expect(prompt).toContain('博物馆楼组，按卫星影像描迹。')
    expect(prompt).toContain('参考高度：约 16 m（约 2 层）')
    expect(prompt).toContain('宽约 40 m × 深约 24 m，占地约 2100 m²')
    expect(prompt).toContain('createModel(THREE, params = {})')
    expect(prompt).toContain('collisionPolicy')
    expect(prompt).toContain('占地区域多边形')
  })

  it('校门建筑会补充低矮横向门楼约束；缺失描述/指标时不臆造', () => {
    const prompt = buildReferenceFeatureBasePrompt({
      name: '南门',
      size: { width: 18, depth: 4, height: 6, wallHeight: 5, floors: 1 },
      featureInfo: { name: '南门', typeLabel: '建筑（校门）', kind: 'gate', isGateStructure: true, metrics: { heightM: 5, floors: 1 } },
    })
    expect(prompt).toContain('建筑（校门）（kind：gate）')
    expect(prompt).toContain('校门/门楼体块')
    expect(prompt).toContain('宽约 18 m × 深约 4 m')
    expect(prompt).not.toContain('占地约')
  })

  it('自动把建筑 footprint 转成 area 占地区域约束并拼接原 footprintPrompt 后缀', () => {
    const geometry = sampleGeometry()
    const constraint = buildReferenceFeatureFootprintConstraint(geometry)
    expect(constraint).toEqual({
      mode: 'area',
      points: geometry.footprintLocal.map(point => ({ x: point.x, z: point.z })),
    })
    const request = buildReferenceFeatureOptimizeRequest(geometry)
    expect(request.footprint).toEqual(constraint)
    expect(request.generationPrompt).toContain(request.prompt)
    expect(request.generationPrompt).toContain('底面必须贴合给定的占地区域多边形')
    expect(request.generationPrompt).toContain('(-20.00, -12.00)')
    expect(buildReferenceFeatureFootprintConstraint({ footprintLocal: [{ x: 0, z: 0 }] })).toBeNull()
  })

  it('网络/网关错误转换为清晰提示并保留原始信息', () => {
    expect(describeReferenceFeatureAiError(new Error('Failed to fetch')))
      .toContain('无法连接 AI 服务')
    expect(describeReferenceFeatureAiError(new Error('模型生成失败：HTTP 503')))
      .toContain('AI 服务暂时不可用')
    expect(describeReferenceFeatureAiError(new Error('AI 模型碰撞声明缺少目标部件')))
      .toBe('AI 模型碰撞声明缺少目标部件')
    expect(describeReferenceFeatureAiError(null)).toBe('未知错误')
  })
})
