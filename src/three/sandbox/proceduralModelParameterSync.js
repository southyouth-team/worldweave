/**
 * 程序化模型修改后的参数值对账。
 *
 * 模型源码修改（AI 编辑/参数修改）会生成新的 modelParameters 定义，但实例上仍保存着
 * 上一版的 proceduralModelParameterValues。若直接把这些旧值传给新源码，旧值会覆盖
 * 新源码的默认值（例如道路把 surfaceColor 默认值改成柏油深灰后，旧值 #a7a295 仍被
 * 传入 params，最终渲染仍是浅色路面）。
 *
 * 这里的通用规则：
 * - 显式修改的参数量（本次用户/参数面板明确传入的值）始终保留；
 * - 旧值恰好等于旧定义默认值、而新定义默认值已变化时，采用新默认值（旧默认值不是用户定制）；
 * - 旧值不再符合新参数定义（type/options/min/max）时，回落到新默认值；
 * - 新参数取新默认值；被移除的参数丢弃（旧模型没有定义过的遗留键保留）；
 * - resetToDefaults=true 时（仅用于验收失败后的重试），未显式修改的参数全部回到新默认值。
 */

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasOwn(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key)
}

export function valuesEqual(left, right) {
  if (left === right) return true
  if (Number.isNaN(left) && Number.isNaN(right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((item, index) => valuesEqual(item, right[index]))
  }
  if (isPlainObject(left) || isPlainObject(right)) {
    if (!isPlainObject(left) || !isPlainObject(right)) return false
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    if (leftKeys.length !== rightKeys.length) return false
    return leftKeys.every(key => hasOwn(right, key) && valuesEqual(left[key], right[key]))
  }
  return false
}

function normalizeDefinitions(input) {
  if (!Array.isArray(input)) return []
  const seen = new Set()
  const result = []
  for (const item of input) {
    if (!item || typeof item !== 'object') continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    result.push({ ...item, id })
  }
  return result
}

function isValueCompatible(definition, value) {
  if (!definition || value === undefined || value === null) return false
  const type = typeof definition.type === 'string' ? definition.type.toLowerCase() : ''
  if (type === 'color') return typeof value === 'string' && value.trim().length > 0
  if (type === 'number') {
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return false
    if (Number.isFinite(Number(definition.min)) && numeric < Number(definition.min)) return false
    if (Number.isFinite(Number(definition.max)) && numeric > Number(definition.max)) return false
    return true
  }
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'select' || type === 'option' || type === 'enum') {
    const options = Array.isArray(definition.options) ? definition.options : []
    if (!options.length) return true
    return options.some(option => {
      const optionValue = isPlainObject(option) ? option.value : option
      return valuesEqual(optionValue, value)
    })
  }
  if (type === 'text' || type === 'string') return typeof value === 'string'
  return true
}

/**
 * @returns {{ values: Record<string, any>, changed: boolean, resetIds: string[] }}
 */
export function reconcileProceduralParameterValues({
  previousDefinitions = [],
  previousValues = {},
  nextDefinitions = [],
  explicitValues = {},
  resetToDefaults = false,
} = {}) {
  const previousDefs = normalizeDefinitions(previousDefinitions)
  const nextDefs = normalizeDefinitions(nextDefinitions)
  const prevValues = isPlainObject(previousValues) ? previousValues : {}
  const explicit = isPlainObject(explicitValues) ? explicitValues : {}
  const nextIds = new Set(nextDefs.map(item => item.id))
  const resetIds = []

  if (!nextDefs.length) {
    const values = { ...prevValues, ...explicit }
    return { values, changed: !valuesEqual(values, prevValues), resetIds }
  }

  const previousById = new Map(previousDefs.map(item => [item.id, item]))
  const previousIds = new Set(previousDefs.map(item => item.id))
  const values = {}

  for (const definition of nextDefs) {
    const id = definition.id
    if (hasOwn(explicit, id)) {
      values[id] = explicit[id]
      continue
    }
    if (resetToDefaults) {
      if (definition.default !== undefined) {
        values[id] = definition.default
        if (!hasOwn(prevValues, id) || !valuesEqual(prevValues[id], definition.default)) resetIds.push(id)
      } else if (hasOwn(prevValues, id)) {
        values[id] = prevValues[id]
      }
      continue
    }
    const previousDefinition = previousById.get(id)
    const hasPreviousValue = hasOwn(prevValues, id)
    const previousValue = prevValues[id]
    if (hasPreviousValue && previousDefinition) {
      const previousDefault = previousDefinition.default
      const nextDefault = definition.default
      const previousWasDefault = previousDefault !== undefined && valuesEqual(previousValue, previousDefault)
      const defaultChanged = previousDefault !== undefined
        && nextDefault !== undefined
        && !valuesEqual(previousDefault, nextDefault)
      if ((previousWasDefault && defaultChanged) || !isValueCompatible(definition, previousValue)) {
        if (nextDefault !== undefined) {
          values[id] = nextDefault
          resetIds.push(id)
        } else {
          values[id] = previousValue
        }
      } else {
        values[id] = previousValue
      }
    } else if (hasPreviousValue && !previousDefinition) {
      // 旧模型没有导出参数定义：无法判断旧值是否为默认值，保留旧值。
      values[id] = previousValue
    } else if (definition.default !== undefined) {
      values[id] = definition.default
      resetIds.push(id)
    }
  }

  // 新定义里已删除的参数丢弃；旧模型从未声明过的遗留键保留，避免破坏 legacy 源码。
  for (const [id, value] of Object.entries(prevValues)) {
    if (nextIds.has(id)) continue
    if (!previousIds.has(id)) values[id] = value
  }
  for (const [id, value] of Object.entries(explicit)) {
    if (!nextIds.has(id)) values[id] = value
  }

  return { values, changed: !valuesEqual(values, prevValues), resetIds }
}
