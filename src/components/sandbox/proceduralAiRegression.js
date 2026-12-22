// 程序化/GLB AI 修改的视觉回归判定与回退说明（纯逻辑，可单测）。
// 结合服务端结构化范围检查、模型指纹差异和视觉回归报告，给出是否保留候选及具体原因。

const PASSING_VERDICTS = new Set(['improved', 'passed'])
const FAILING_VERDICTS = new Set(['worse', 'unchanged', 'not_achieved', 'failed'])

function cleanReasons(value, max = 8) {
  if (!Array.isArray(value)) return []
  return value
    .map(item => (typeof item === 'string' ? item.trim() : (item && typeof item.message === 'string' ? item.message.trim() : '')))
    .filter(Boolean)
    .slice(0, max)
}

function normalizeVerdict(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (PASSING_VERDICTS.has(text)) return text
  if (FAILING_VERDICTS.has(text)) return text
  if (text === 'unchanged' || text === 'no_change') return 'unchanged'
  if (text === 'not_achieved' || text === 'not-achieved') return 'not_achieved'
  return ''
}

/** Normalize the visual regression section of an inspection report. */
export function evaluateVisualRegression(report) {
  if (!report || typeof report !== 'object') {
    return {
      verdict: 'unverified',
      achieved: false,
      regressed: false,
      unchanged: false,
      passed: false,
      reasons: ['视觉回归未返回有效结果'],
    }
  }
  const regression = report.regression && typeof report.regression === 'object' ? report.regression : {}
  let verdict = normalizeVerdict(regression.verdict ?? report.verdict)
  let achieved = typeof regression.achieved === 'boolean'
    ? regression.achieved
    : (typeof report.achieved === 'boolean' ? report.achieved : null)
  let regressed = typeof regression.regressed === 'boolean'
    ? regression.regressed
    : (typeof report.regressed === 'boolean' ? report.regressed : null)
  let unchanged = typeof regression.unchanged === 'boolean'
    ? regression.unchanged
    : (typeof report.unchanged === 'boolean' ? report.unchanged : null)
  const reasons = [
    ...cleanReasons(regression.reasons),
    ...cleanReasons(report.changeNotes),
  ]
  if (!verdict) {
    const issues = Array.isArray(report.issues) ? report.issues : []
    if (report.passed === true) verdict = 'passed'
    else if (issues.some(issue => ['critical', 'major'].includes(issue?.severity))) verdict = 'worse'
    else verdict = 'failed'
  }
  if (achieved === null) achieved = PASSING_VERDICTS.has(verdict)
  if (regressed === null) regressed = verdict === 'worse'
  if (unchanged === null) unchanged = verdict === 'unchanged'
  const issues = Array.isArray(report.issues) ? report.issues : []
  const hasMajorIssues = issues.some(issue => ['critical', 'major'].includes(issue?.severity))
  if (hasMajorIssues && PASSING_VERDICTS.has(verdict)) {
    verdict = 'worse'
    achieved = false
    regressed = true
  }
  if (hasMajorIssues) regressed = true
  const passed = PASSING_VERDICTS.has(verdict) && achieved && !regressed && !unchanged
  if (!passed && !reasons.length) {
    const issueReasons = (Array.isArray(report.issues) ? report.issues : [])
      .map(issue => (typeof issue?.issue === 'string' ? issue.issue.trim() : ''))
      .filter(Boolean)
      .slice(0, 4)
    if (issueReasons.length) reasons.push(...issueReasons)
    else if (typeof report.summary === 'string' && report.summary.trim()) reasons.push(report.summary.trim())
    else reasons.push('视觉回归判定未通过（' + verdict + '）')
  }
  return {
    verdict,
    achieved,
    regressed,
    unchanged,
    passed,
    reasons: [...new Set(reasons)].slice(0, 8),
  }
}

function verdictToStatus(visual) {
  if (visual.passed) return 'passed'
  if (visual.verdict === 'unverified') return 'unverified'
  if (visual.verdict === 'unchanged' || visual.unchanged) return 'unchanged'
  if (visual.verdict === 'worse' || visual.regressed || visual.verdict === 'failed') return 'regressed'
  if (!visual.achieved || visual.verdict === 'not_achieved') return 'not_achieved'
  return 'unverified'
}

/** Combine scope/size checks and visual regression into one keep-or-rollback verdict. */
export function evaluateProceduralEditRegression({
  scopeProblems = [],
  overallProblems = [],
  visualReport = null,
  visualError = '',
} = {}) {
  const scope = cleanReasons(scopeProblems, 12)
  const overall = cleanReasons(overallProblems, 8)
  const visual = evaluateVisualRegression(visualReport)
  if (visualError && !visualReport) {
    visual.passed = false
    visual.verdict = 'unverified'
    visual.reasons = [String(visualError).trim() || '视觉回归未完成']
  }
  if (scope.length) {
    return {
      ok: false,
      status: 'out_of_scope',
      verdict: 'out_of_scope',
      reasons: scope,
      visual,
      overallProblems: overall,
      summary: '候选修改被拒绝并回退：改动了修改计划之外的部件（' + scope.join('；') + '）',
    }
  }
  if (overall.length) {
    return {
      ok: false,
      status: 'size_anomaly',
      verdict: 'size_anomaly',
      reasons: overall,
      visual,
      overallProblems: overall,
      summary: '候选修改被拒绝并回退：模型整体尺寸/完整性异常（' + overall.join('；') + '）',
    }
  }
  if (!visual.passed) {
    const status = verdictToStatus(visual)
    const label = status === 'unchanged'
      ? '修改后几乎无可见变化'
      : status === 'not_achieved'
        ? '未达成修改要求'
        : status === 'regressed'
          ? '修改后变差或引入明显破坏'
          : '视觉回归未完成，无法确认修改有效'
    return {
      ok: false,
      status,
      verdict: status,
      reasons: visual.reasons,
      visual,
      overallProblems: overall,
      summary: '候选修改被拒绝并回退：' + label + (visual.reasons.length ? '（' + visual.reasons.join('；') + '）' : ''),
    }
  }
  return {
    ok: true,
    status: 'passed',
    verdict: visual.verdict,
    reasons: visual.reasons,
    visual,
    overallProblems: overall,
    summary: '回归校验通过：修改要求已达成，计划外部件保持不变。'
      + (visual.reasons.length ? '（' + visual.reasons.join('；') + '）' : ''),
  }
}

/** Feedback text appended to the retry instruction after a rolled-back attempt. */
export function buildRegressionRetryFeedback(result) {
  if (!result || result.ok) return ''
  const reasons = cleanReasons(result.reasons, 8)
  const detail = reasons.length ? reasons.join('；') : result.summary || '回归校验未通过'
  const scopeNote = result.status === 'out_of_scope'
    ? '必须严格只修改修改计划中列出的目标部件，其他部件保持原样。'
    : '必须真正实现 expectedVisualChange，同时保持模型原有部件与整体比例不被破坏。'
  return '上一次候选修改已被自动回退：' + detail + '。' + scopeNote + ' 请重新生成满足要求的候选。'
}

/** Chat/task panel text for a regression verdict. */
export function describeRegressionSummary(result) {
  if (!result) return ''
  return result.summary || (result.ok ? '回归校验通过' : '候选修改未通过回归校验')
}
