<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  aiTaskStatusLabel,
  formatElapsed,
  getAiTaskActiveDetail,
  getAiTaskStageSteps,
} from './editorUx.js'

const props = defineProps({
  tasks: { type: Array, default: () => [] },
})
const emit = defineEmits(['close', 'view', 'cancel', 'abandon', 'retry', 'remove', 'toggle-minimize'])

const now = ref(Date.now())
const collapsed = ref(false)
let timer = null

const STATUS_ORDER = { running: 0, queued: 1, pending: 2, failed: 3 }

const orderedTasks = computed(() => [...props.tasks].sort((a, b) => {
  const orderDiff = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)
  if (orderDiff) return orderDiff
  return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)
}))
const runningCount = computed(() => props.tasks.filter(task => task.status === 'running').length)
const queuedCount = computed(() => props.tasks.filter(task => task.status === 'queued').length)
const pendingCount = computed(() => props.tasks.filter(task => task.status === 'pending').length)
const failedCount = computed(() => props.tasks.filter(task => task.status === 'failed').length)
const activeCount = computed(() => runningCount.value + queuedCount.value)
const summaryText = computed(() => {
  if (!props.tasks.length) return '暂无任务'
  const parts = []
  if (activeCount.value) parts.push(`${activeCount.value} 个进行中`)
  if (pendingCount.value) parts.push(`${pendingCount.value} 个待确认`)
  if (failedCount.value) parts.push(`${failedCount.value} 个失败`)
  return parts.join(' · ') || '暂无进行中的任务'
})

function elapsed(task) {
  if (task.status === 'running') return `已用 ${formatElapsed(task.startedAt, 0, now.value)}`
  if (task.finishedAt) return `耗时 ${formatElapsed(task.startedAt, task.finishedAt, now.value)}`
  return ''
}

function queuePosition(task) {
  const index = orderedTasks.value.findIndex(item => item.id === task.id)
  const ahead = orderedTasks.value
    .slice(0, Math.max(0, index))
    .filter(item => item.status === 'running' || item.status === 'queued').length
  return Math.max(1, ahead)
}

function steps(task) {
  return getAiTaskStageSteps(task)
}

function progressPercent(task) {
  const list = steps(task)
  if (!list.length) return 0
  const value = list.reduce((sum, step) => sum + (step.status === 'done' ? 1 : step.status === 'active' ? 0.45 : 0), 0)
  return Math.max(4, Math.round((value / list.length) * 100))
}

function activeDetail(task) {
  return getAiTaskActiveDetail(task)
}

function titleOf(task) {
  return `${task.featureName} · ${task.modeLabel}`
}

onMounted(() => {
  timer = window.setInterval(() => { now.value = Date.now() }, 1000)
})
onBeforeUnmount(() => {
  if (timer !== null) window.clearInterval(timer)
  timer = null
})
</script>

<template>
  <section class="atd" role="region" aria-label="AI 任务" :class="{ collapsed }">
    <header class="atd__head">
      <button type="button" class="atd__head-main" :aria-expanded="!collapsed" @click="collapsed = !collapsed">
        <strong>AI 任务</strong>
        <span>{{ summaryText }}</span>
      </button>
      <div class="atd__head-actions">
        <button type="button" class="atd__chevron" :aria-label="collapsed ? '展开任务面板' : '收起任务面板'" @click="collapsed = !collapsed">
          <span :class="{ up: collapsed }" aria-hidden="true"></span>
        </button>
        <button type="button" class="atd__close" aria-label="关闭任务面板" @click="emit('close')">×</button>
      </div>
    </header>

    <div v-show="!collapsed" class="atd__list">
      <div v-if="!tasks.length" class="atd__empty">
        <strong>还没有 AI 任务</strong>
        <span>选中参考底景建筑后，在检查器点击「AI 优化」。任务会在后台运行，可继续编辑其他内容。</span>
      </div>

      <article
        v-for="task in orderedTasks"
        :key="task.id"
        class="atd__card"
        :class="['is-' + task.status, { minimized: task.status === 'running' && task.minimized }]"
      >
        <header class="atd__card-head">
          <div class="atd__card-title">
            <span v-if="task.status === 'running'" class="atd__spinner" aria-hidden="true"></span>
            <strong :title="titleOf(task)">{{ titleOf(task) }}</strong>
          </div>
          <span class="atd__badge" :class="'is-' + task.status">{{ aiTaskStatusLabel(task.status) }}</span>
        </header>

        <template v-if="task.status === 'running'">
          <template v-if="!task.minimized">
            <ol class="atd__steps" aria-label="生成阶段">
              <li v-for="step in steps(task)" :key="step.key" :class="'is-' + step.status">
                <span class="atd__step-mark" aria-hidden="true">{{ step.status === 'done' ? '✓' : step.status === 'failed' ? '!' : step.status === 'active' ? '●' : '○' }}</span>
                <span>{{ step.label }}</span>
              </li>
            </ol>
            <div class="atd__bar" aria-hidden="true"><span :style="{ width: progressPercent(task) + '%' }"></span></div>
            <p v-if="activeDetail(task)" class="atd__detail">{{ activeDetail(task) }}</p>
          </template>
          <div class="atd__meta-row">
            <span>{{ elapsed(task) }}</span>
            <span class="atd__card-actions">
              <button type="button" class="atd__btn" @click="emit('toggle-minimize', task.id)">{{ task.minimized ? '展开' : '最小化' }}</button>
              <button type="button" class="atd__btn danger" @click="emit('cancel', task.id)">取消</button>
            </span>
          </div>
        </template>

        <template v-else-if="task.status === 'queued'">
          <div class="atd__meta-row">
            <span>前面还有 {{ queuePosition(task) }} 个任务</span>
            <span class="atd__card-actions">
              <button type="button" class="atd__btn" @click="emit('cancel', task.id)">取消</button>
            </span>
          </div>
        </template>

        <template v-else-if="task.status === 'pending'">
          <div class="atd__meta-row">
            <span>已完成，等待预览确认<span v-if="elapsed(task)"> · {{ elapsed(task) }}</span></span>
            <span class="atd__card-actions">
              <button type="button" class="atd__btn primary" @click="emit('view', task.id)">查看结果</button>
              <button type="button" class="atd__btn" @click="emit('abandon', task.id)">放弃</button>
            </span>
          </div>
        </template>

        <template v-else>
          <p class="atd__error">{{ task.error || '任务执行失败' }}</p>
          <div class="atd__meta-row">
            <span>{{ elapsed(task) }}</span>
            <span class="atd__card-actions">
              <button type="button" class="atd__btn" @click="emit('retry', task.id)">重试</button>
              <button type="button" class="atd__btn" @click="emit('remove', task.id)">移除</button>
            </span>
          </div>
        </template>
      </article>
    </div>
  </section>
</template>

<style scoped>
.atd { display: flex; flex-direction: column; max-height: min(70dvh, 580px); overflow: hidden; border: 1px solid rgba(15, 42, 34, 0.12); border-radius: 16px; color: var(--ws-ink, #0f2a22); background: #fdfcf8; box-shadow: 0 22px 56px rgba(4, 18, 13, 0.3); font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif; font-size: 13px; }
.atd.collapsed { max-height: none; }
.atd__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 13px 16px; border-bottom: 1px solid rgba(15, 42, 34, 0.1); }
.atd.collapsed .atd__head { border-bottom: 0; }
.atd__head-main { display: flex; align-items: baseline; gap: 10px; min-width: 0; padding: 0; border: 0; color: inherit; background: transparent; cursor: pointer; font: inherit; text-align: left; }
.atd__head-main strong { flex: none; font-size: 15px; font-weight: 700; }
.atd__head-main span { color: var(--ws-ink-soft, #4c665a); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.atd__head-actions { display: flex; align-items: center; gap: 4px; flex: none; }
.atd__chevron, .atd__close { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft, #4c665a); background: transparent; cursor: pointer; font-size: 18px; line-height: 1; }
.atd__chevron:hover, .atd__close:hover { background: rgba(15, 42, 34, 0.07); color: var(--ws-ink, #0f2a22); }
.atd__chevron span { width: 8px; height: 8px; border-right: 1.8px solid currentColor; border-bottom: 1.8px solid currentColor; transform: rotate(45deg) translateY(-2px); transition: transform 0.15s; }
.atd__chevron span.up { transform: rotate(-135deg) translateY(-2px); }
.atd__list { min-height: 0; overflow-y: auto; padding: 12px; display: grid; gap: 10px; scrollbar-width: thin; scrollbar-color: rgba(15, 42, 34, 0.24) transparent; }
.atd__list::-webkit-scrollbar { width: 8px; }
.atd__list::-webkit-scrollbar-thumb { background: rgba(15, 42, 34, 0.2); border-radius: 8px; }
.atd__empty { display: grid; gap: 6px; padding: 18px 12px 20px; color: var(--ws-ink-soft, #4c665a); text-align: center; font-size: 12px; line-height: 1.65; }
.atd__empty strong { color: var(--ws-ink, #0f2a22); font-size: 14px; }
.atd__card { display: grid; gap: 9px; padding: 12px 13px; border: 1px solid rgba(15, 42, 34, 0.12); border-radius: 12px; background: #ffffff; }
.atd__card.is-running { border-color: rgba(53, 201, 155, 0.45); box-shadow: 0 4px 14px rgba(53, 201, 155, 0.08); }
.atd__card.is-failed { border-color: #efc2b8; background: #fffaf8; }
.atd__card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.atd__card-title { display: flex; align-items: center; gap: 7px; min-width: 0; }
.atd__card-title strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: 700; }
.atd__spinner { width: 13px; height: 13px; flex: none; border: 2px solid rgba(53, 201, 155, 0.25); border-top-color: #1f9d78; border-radius: 50%; animation: atd-spin 0.9s linear infinite; }
@keyframes atd-spin { to { transform: rotate(360deg); } }
.atd__badge { flex: none; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; line-height: 1.5; }
.atd__badge.is-running { color: #0c5c44; background: #d9f7eb; }
.atd__badge.is-queued { color: #5f6f67; background: #edf0ed; }
.atd__badge.is-pending { color: #7c560a; background: #fff0c9; }
.atd__badge.is-failed { color: #9a3322; background: #ffe4dd; }
.atd__steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin: 0; padding: 0; list-style: none; }
.atd__steps li { display: flex; align-items: center; gap: 4px; min-width: 0; color: #86978e; font-size: 12px; white-space: nowrap; }
.atd__steps li.is-done { color: #1f7f63; }
.atd__steps li.is-active { color: var(--ws-ink, #0f2a22); font-weight: 700; }
.atd__steps li.is-failed { color: #a53c28; }
.atd__step-mark { font-size: 11px; line-height: 1; }
.atd__bar { height: 4px; border-radius: 999px; background: #e7ece9; overflow: hidden; }
.atd__bar span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #35c99b, #7ff0c8); transition: width 0.3s ease; }
.atd__detail { margin: 0; color: var(--ws-ink-soft, #4c665a); font-size: 12px; line-height: 1.5; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.atd__meta-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--ws-ink-soft, #4c665a); font-size: 12px; font-variant-numeric: tabular-nums; }
.atd__card-actions { display: flex; align-items: center; gap: 6px; flex: none; }
.atd__btn { height: 28px; padding: 0 11px; border: 1px solid rgba(15, 42, 34, 0.16); border-radius: 8px; color: var(--ws-ink, #0f2a22); background: #ffffff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; }
.atd__btn:hover { border-color: rgba(15, 42, 34, 0.3); background: #f5f4ee; }
.atd__btn.primary { border-color: transparent; color: #073b2e; background: var(--ws-mint, #7ff0c8); }
.atd__btn.primary:hover { filter: brightness(1.04); }
.atd__btn.danger { color: #a53c28; border-color: #efc2b8; }
.atd__btn.danger:hover { background: #fff0ec; }
.atd__error { margin: 0; padding: 8px 10px; border-radius: 8px; color: #8c2f20; background: #fff0ec; font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) { .atd__spinner { animation: none; } }
@media (pointer: coarse), (max-width: 600px) {
  .atd__chevron, .atd__close { width: 40px; height: 40px; }
  .atd__btn { min-height: 40px; }
  .atd__steps { grid-template-columns: repeat(2, 1fr); row-gap: 4px; }
}
</style>
