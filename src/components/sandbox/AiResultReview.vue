<script setup>
import { computed, ref, watch } from 'vue'
import ModelPreviewCanvas from './ModelPreviewCanvas.vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  task: { type: Object, default: null },
  originalModel: { type: Object, default: null },
  candidateModel: { type: Object, default: null },
  conflict: { type: String, default: '' },
  applying: { type: Boolean, default: false },
  applyError: { type: String, default: '' },
})
const emit = defineEmits(['close', 'abandon', 'refine-again', 'apply'])

const viewMode = ref('split')
const conflictConfirmed = ref(false)

watch(() => props.open, value => {
  if (value) {
    viewMode.value = 'split'
    conflictConfirmed.value = false
  }
})
watch(() => props.conflict, () => {
  conflictConfirmed.value = false
})

const report = computed(() => props.task?.qcReport || null)
const reportPassed = computed(() => report.value?.passed === true)
const reportScore = computed(() => {
  const score = Number(report.value?.score)
  return Number.isFinite(score) ? Math.round(score) : null
})
const issues = computed(() => Array.isArray(report.value?.issues) ? report.value.issues : [])
const footprintPoints = computed(() => Array.isArray(props.task?.footprintPoints) ? props.task.footprintPoints : [])
const planSummary = computed(() => props.task?.planSummary || '')
const regression = computed(() => props.task?.regression || null)
const regressionReasons = computed(() => Array.isArray(regression.value?.reasons) ? regression.value.reasons : [])

const applyLabel = computed(() => {
  if (props.applying) return '正在应用…'
  if (props.conflict) return conflictConfirmed.value ? '确认覆盖并应用' : '应用到场景'
  return '应用到场景'
})

function severityLabel(severity) {
  if (severity === 'critical') return '严重'
  if (severity === 'major') return '主要'
  return '轻微'
}

function onApplyClick() {
  if (props.applying) return
  if (props.conflict && !conflictConfirmed.value) {
    conflictConfirmed.value = true
    return
  }
  emit('apply')
}

function onBackdropClick(event) {
  if (event.target === event.currentTarget) emit('close')
}
</script>

<template>
  <div v-if="open && task" class="arr" @click="onBackdropClick">
    <section class="arr__card" role="dialog" aria-modal="true" aria-labelledby="arr-title">
      <header class="arr__head">
        <div>
          <h2 id="arr-title">AI 优化结果</h2>
          <p>{{ task.featureName }} · {{ task.modeLabel }}</p>
        </div>
        <button type="button" class="arr__close" aria-label="关闭结果预览" @click="emit('close')">×</button>
      </header>

      <div class="arr__body">
        <div class="arr__left">
          <div class="arr__toolbar">
            <div class="arr__views" role="tablist" aria-label="结果对比方式">
              <button type="button" role="tab" :class="{ active: viewMode === 'split' }" :aria-selected="viewMode === 'split'" @click="viewMode = 'split'">并排对比</button>
              <button type="button" role="tab" :class="{ active: viewMode === 'new' }" :aria-selected="viewMode === 'new'" @click="viewMode = 'new'">仅看新模型</button>
              <button type="button" role="tab" :class="{ active: viewMode === 'original' }" :aria-selected="viewMode === 'original'" @click="viewMode = 'original'">仅看原模型</button>
            </div>
            <span class="arr__view-note">渲染视角：3/4 等轴测</span>
          </div>

          <div class="arr__previews" :class="'is-' + viewMode">
            <ModelPreviewCanvas
              v-if="viewMode !== 'new'"
              :model="originalModel"
              :footprint-points="footprintPoints"
              label="原模型"
            />
            <ModelPreviewCanvas
              v-if="viewMode !== 'original'"
              :model="candidateModel"
              :footprint-points="footprintPoints"
              label="AI 新模型"
              badge="新"
              accent="new"
            />
          </div>
        </div>

        <aside class="arr__side">
          <div class="arr__qc" :class="{ passed: reportPassed, failed: report && !reportPassed }">
            <div class="arr__qc-head">
              <strong>视觉质检</strong>
              <span v-if="!report" class="arr__qc-pill unknown">未完成</span>
              <span v-else-if="reportPassed" class="arr__qc-pill passed">通过</span>
              <span v-else class="arr__qc-pill failed">未通过</span>
            </div>
            <div class="arr__score">
              <strong>{{ reportScore != null ? reportScore : '—' }}</strong>
              <span>/ 100</span>
            </div>
            <p v-if="report?.summary" class="arr__summary">{{ report.summary }}</p>
            <p v-else-if="!report" class="arr__summary">本次未取得可用的视觉质检报告，仍可人工预览对比后决定是否应用。</p>
            <ul v-if="issues.length" class="arr__issues">
              <li v-for="(issue, index) in issues" :key="index" :class="'sev-' + (issue.severity || 'minor')">
                <span class="arr__issue-dot" aria-hidden="true"></span>
                <span><b>{{ severityLabel(issue.severity) }}：</b>{{ issue.issue || issue.message || '未说明问题' }}</span>
              </li>
            </ul>
          </div>

          <div v-if="planSummary || regression" class="arr__detail arr__regression">
            <div v-if="planSummary"><span>修改计划</span><b>{{ planSummary }}</b></div>
            <template v-if="regression">
              <div><span>回归校验</span><b>{{ regression.ok ? '通过' : '未通过' }} · {{ regression.verdict }}</b></div>
              <div v-if="regressionReasons.length"><span>结论说明</span><b>{{ regressionReasons.join('；') }}</b></div>
            </template>
          </div>

          <div class="arr__detail">
            <div><span>优化方式</span><b>{{ task.modeLabel }}</b></div>
            <div><span>生成模式</span><b>{{ task.staged ? '分阶段生成' : '单次生成' }}</b></div>
            <div v-if="task.instruction"><span>补充要求</span><b>{{ task.instruction }}</b></div>
            <div v-if="task.referenceImageName"><span>参考图</span><b>{{ task.referenceImageName }}</b></div>
          </div>

          <p v-if="conflict" class="arr__conflict" role="alert">
            <strong>检测到冲突：</strong>{{ conflict }}。应用会覆盖当前场景里的该建筑；如不希望覆盖，请先放弃结果或稍后重试。再次点击「确认覆盖并应用」才会替换。
          </p>
          <p v-if="applyError" class="arr__error" role="alert">{{ applyError }}</p>

          <p class="arr__note">应用后仅替换场景中的该建筑，<strong>不会自动保存</strong>；保存状态会显示为未保存，确认后请点击顶栏「保存」。</p>
        </aside>
      </div>

      <footer class="arr__foot">
        <button type="button" class="arr__abandon" :disabled="applying" @click="emit('abandon')">放弃结果</button>
        <div class="arr__foot-right">
          <button type="button" class="arr__again" :disabled="applying" @click="emit('refine-again')">再改一次</button>
          <button type="button" class="arr__apply" :class="{ conflict: Boolean(conflict && conflictConfirmed) }" :disabled="applying" @click="onApplyClick">{{ applyLabel }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.arr { position: fixed; z-index: 62; inset: 0; display: grid; place-items: center; padding: 20px; background: rgba(4, 18, 13, 0.58); backdrop-filter: blur(3px); }
.arr__card { width: min(1080px, 100%); max-height: calc(100dvh - 40px); box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; border: 1px solid rgba(15, 42, 34, 0.1); border-radius: 18px; color: var(--ws-ink, #0f2a22); background: #fdfcf8; box-shadow: 0 28px 80px rgba(3, 16, 11, 0.38); font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif; font-size: 13px; }
.arr__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 22px 14px; border-bottom: 1px solid rgba(15, 42, 34, 0.1); }
.arr__head h2 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: 0.3px; }
.arr__head p { margin: 4px 0 0; color: var(--ws-ink-soft, #4c665a); font-size: 13px; }
.arr__close { width: 30px; height: 30px; flex: none; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft, #4c665a); background: transparent; cursor: pointer; font-size: 22px; line-height: 1; }
.arr__close:hover { background: rgba(15, 42, 34, 0.07); }
.arr__body { min-height: 0; flex: 1; overflow-y: auto; display: grid; grid-template-columns: minmax(0, 1fr) 292px; gap: 18px; padding: 16px 22px; }
.arr__left { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.arr__toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.arr__views { display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px; background: #eef1ee; }
.arr__views button { height: 28px; padding: 0 12px; border: 0; border-radius: 8px; color: var(--ws-ink-soft, #4c665a); background: transparent; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; }
.arr__views button.active { color: var(--ws-ink, #0f2a22); background: #ffffff; box-shadow: 0 2px 6px rgba(8, 28, 20, 0.1); }
.arr__view-note { color: var(--ws-ink-dim, #6f8679); font-size: 12px; }
.arr__previews { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; min-height: 360px; }
.arr__previews.is-new, .arr__previews.is-original { grid-template-columns: 1fr; }
.arr__previews > * { min-height: 360px; }
.arr__side { min-width: 0; display: flex; flex-direction: column; gap: 12px; }
.arr__qc { padding: 13px 14px; border: 1px solid rgba(15, 42, 34, 0.12); border-radius: 12px; background: #ffffff; }
.arr__qc.passed { border-color: rgba(53, 201, 155, 0.4); }
.arr__qc.failed { border-color: #efc2b8; }
.arr__qc-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.arr__qc-head strong { color: var(--ws-ink-soft, #4c665a); font-size: 12px; font-weight: 600; }
.arr__qc-pill { padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.arr__qc-pill.passed { color: #0c5c44; background: #d9f7eb; }
.arr__qc-pill.failed { color: #9a3322; background: #ffe4dd; }
.arr__qc-pill.unknown { color: #5f6f67; background: #edf0ed; }
.arr__score { display: flex; align-items: baseline; gap: 5px; margin-top: 8px; }
.arr__score strong { font-size: 36px; font-weight: 800; line-height: 1.05; letter-spacing: -0.5px; }
.arr__score span { color: var(--ws-ink-dim, #6f8679); font-size: 12px; }
.arr__summary { margin: 6px 0 0; color: var(--ws-ink-soft, #4c665a); font-size: 12px; line-height: 1.6; }
.arr__issues { display: grid; gap: 7px; margin: 10px 0 0; padding: 10px 0 0; border-top: 1px solid rgba(15, 42, 34, 0.08); list-style: none; }
.arr__issues li { display: flex; align-items: flex-start; gap: 7px; color: var(--ws-ink-soft, #4c665a); font-size: 12px; line-height: 1.5; }
.arr__issues b { color: var(--ws-ink, #0f2a22); font-weight: 600; }
.arr__issue-dot { width: 7px; height: 7px; flex: none; margin-top: 5px; border-radius: 50%; background: #7fa091; }
.arr__issues li.sev-major .arr__issue-dot { background: #e3a13a; }
.arr__issues li.sev-critical .arr__issue-dot { background: #d4563f; }
.arr__detail { display: grid; gap: 7px; padding: 12px 13px; border: 1px solid rgba(15, 42, 34, 0.1); border-radius: 12px; background: #f4f3ed; }
.arr__regression { border-color: rgba(53, 201, 155, 0.35); background: #f2fbf7; }
.arr__detail > div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 12px; }
.arr__detail span { flex: none; color: var(--ws-ink-dim, #6f8679); }
.arr__detail b { min-width: 0; color: var(--ws-ink, #0f2a22); font-weight: 600; text-align: right; overflow-wrap: anywhere; }
.arr__conflict { margin: 0; padding: 10px 11px; border: 1px solid #ecd39a; border-radius: 10px; color: #72530d; background: #fff7df; font-size: 12px; line-height: 1.6; }
.arr__error { margin: 0; padding: 10px 11px; border: 1px solid #efc2b8; border-radius: 10px; color: #8c2f20; background: #fff0ec; font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.arr__note { margin: 0; color: var(--ws-ink-soft, #4c665a); font-size: 12px; line-height: 1.65; }
.arr__note strong { color: #8a4a1f; }
.arr__foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 13px 22px 16px; border-top: 1px solid rgba(15, 42, 34, 0.1); }
.arr__foot button { height: 38px; padding: 0 17px; border-radius: 10px; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; }
.arr__foot button:disabled { opacity: 0.55; cursor: not-allowed; }
.arr__abandon { border: 0; color: #9a4a24; background: transparent; }
.arr__abandon:hover:not(:disabled) { background: #fff1e9; }
.arr__foot-right { display: flex; align-items: center; gap: 10px; }
.arr__again { border: 1px solid rgba(15, 42, 34, 0.18); color: var(--ws-ink, #0f2a22); background: #ffffff; }
.arr__again:hover:not(:disabled) { background: #f4f3ed; }
.arr__apply { border: 0; color: #073b2e; background: var(--ws-mint, #7ff0c8); font-weight: 700; box-shadow: 0 8px 18px rgba(53, 201, 155, 0.2); }
.arr__apply:hover:not(:disabled) { filter: brightness(1.04); }
.arr__apply.conflict { color: #fff; background: #c2553c; box-shadow: 0 8px 18px rgba(194, 85, 60, 0.22); }
@media (max-width: 900px) {
  .arr__body { grid-template-columns: 1fr; }
  .arr__previews { grid-template-columns: 1fr; }
  .arr__previews > * { min-height: 260px; }
}
</style>
