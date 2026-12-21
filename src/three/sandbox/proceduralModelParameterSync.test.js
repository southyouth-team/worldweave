import { describe, expect, it } from 'vitest'
import {
  reconcileProceduralParameterValues,
  valuesEqual,
} from './proceduralModelParameterSync.js'

const oldDefinitions = [
  { id: 'surfaceColor', type: 'color', default: '#a7a295' },
  { id: 'curbColor', type: 'color', default: '#cfc5ae' },
  { id: 'widthScale', type: 'number', default: 1, min: 0.4, max: 3 },
]
const newDefinitions = [
  { id: 'surfaceColor', type: 'color', default: '#3a3d40' },
  { id: 'curbColor', type: 'color', default: '#cfc5ae' },
  { id: 'widthScale', type: 'number', default: 1, min: 0.4, max: 3 },
  { id: 'surfaceRoughness', type: 'number', default: 0.82, min: 0.3, max: 1 },
]

describe('程序化模型参数值对账', () => {
  it('旧值等于旧默认值且新默认值变化时采用新默认值（修复旧参数覆盖新材质默认色）', () => {
    const result = reconcileProceduralParameterValues({
      previousDefinitions: oldDefinitions,
      previousValues: { surfaceColor: '#a7a295', curbColor: '#cfc5ae', widthScale: 1 },
      nextDefinitions: newDefinitions,
    })
    expect(result.values).toEqual({
      surfaceColor: '#3a3d40',
      curbColor: '#cfc5ae',
      widthScale: 1,
      surfaceRoughness: 0.82,
    })
    expect(result.resetIds).toContain('surfaceColor')
    expect(result.changed).toBe(true)
  })

  it('显式修改的参数值始终保留，即使新默认值变化', () => {
    const result = reconcileProceduralParameterValues({
      previousDefinitions: oldDefinitions,
      previousValues: { surfaceColor: '#a7a295', curbColor: '#cfc5ae', widthScale: 1 },
      nextDefinitions: newDefinitions,
      explicitValues: { surfaceColor: '#ff0000' },
    })
    expect(result.values.surfaceColor).toBe('#ff0000')
    expect(result.values.surfaceRoughness).toBe(0.82)
  })

  it('用户定制值不因无关参数定义变化被重置', () => {
    const result = reconcileProceduralParameterValues({
      previousDefinitions: oldDefinitions,
      previousValues: { surfaceColor: '#123456', curbColor: '#cfc5ae', widthScale: 1 },
      nextDefinitions: newDefinitions,
    })
    expect(result.values.surfaceColor).toBe('#123456')
    expect(result.values.curbColor).toBe('#cfc5ae')
  })

  it('新定义不再兼容旧值时回落到新默认值', () => {
    const result = reconcileProceduralParameterValues({
      previousDefinitions: [{ id: 'mode', type: 'select', default: 'a', options: ['a', 'b'] }],
      previousValues: { mode: 'a' },
      nextDefinitions: [{ id: 'mode', type: 'select', default: 'x', options: ['x', 'y'] }],
    })
    expect(result.values.mode).toBe('x')
  })

  it('resetToDefaults 会把未显式指定的参数全部恢复为新默认值，用于验收失败后的重试', () => {
    const result = reconcileProceduralParameterValues({
      previousDefinitions: [
        { id: 'surfaceColor', type: 'color', default: '#3a3d40' },
        { id: 'curbColor', type: 'color', default: '#cfc5ae' },
      ],
      previousValues: { surfaceColor: '#a7a295', curbColor: '#111111' },
      nextDefinitions: [
        { id: 'surfaceColor', type: 'color', default: '#3a3d40' },
        { id: 'curbColor', type: 'color', default: '#cfc5ae' },
      ],
      explicitValues: { curbColor: '#222222' },
      resetToDefaults: true,
    })
    expect(result.values).toEqual({ surfaceColor: '#3a3d40', curbColor: '#222222' })
  })

  it('被移除的参数丢弃，旧模型未声明过的遗留键保留', () => {
    const result = reconcileProceduralParameterValues({
      previousDefinitions: [{ id: 'removed', type: 'number', default: 1 }],
      previousValues: { removed: 2, legacyKey: 'keep' },
      nextDefinitions: [{ id: 'fresh', type: 'number', default: 3 }],
    })
    expect(result.values).toEqual({ fresh: 3, legacyKey: 'keep' })
  })

  it('新源码未导出参数定义时保留旧参数值', () => {
    const result = reconcileProceduralParameterValues({
      previousDefinitions: oldDefinitions,
      previousValues: { surfaceColor: '#a7a295' },
      nextDefinitions: [],
    })
    expect(result.values).toEqual({ surfaceColor: '#a7a295' })
    expect(result.changed).toBe(false)
  })

  it('数值、数组与对象比较支持深比较', () => {
    expect(valuesEqual({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true)
    expect(valuesEqual(1, '1')).toBe(false)
  })
})
