<script setup>
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { formatClockParts } from './editorUx.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  weatherModes: { type: Object, default: () => ({}) },
  weatherIntensityLabel: { type: String, default: '强度' },
  worldSizeText: { type: String, default: '—' },
  chunkCount: { type: Number, default: 0 },
  isReferenceCampusScene: { type: Boolean, default: true },
  referenceCampusStatusText: { type: String, default: '' },
  playerPresetOptions: { type: Array, default: () => [] },
  characterBusy: { type: Boolean, default: false },
  hasSavedCharacter: { type: Boolean, default: false },
  modelCount: { type: Number, default: 0 },
})
const emit = defineEmits([
  'update:open',
  'update:tab',
  'update:timeEnabled',
  'update:time',
  'update:weatherEnabled',
  'update:weather',
  'update:weatherIntensity',
  'update:artificialLightingEnabled',
  'update:windEnabled',
  'update:wind',
  'update:characterSelection',
  'update:characterPrompt',
  'update-environment',
  'apply-weather-mode',
  'open-chunks',
  'open-publish',
  'apply-character',
  'generate-character',
  'import-character',
  'save-character',
  'restore-character',
  'restore-default-character',
  'clear-character',
])

const tab = defineModel('tab', { type: String, default: 'environment' })
const timeEnabled = defineModel('timeEnabled', { type: Boolean, default: true })
const time = defineModel('time', { type: Number, default: 14 })
const weatherEnabled = defineModel('weatherEnabled', { type: Boolean, default: true })
const weather = defineModel('weather', { type: String, default: 'clear' })
const weatherIntensity = defineModel('weatherIntensity', { type: Number, default: 50 })
const artificialLightingEnabled = defineModel('artificialLightingEnabled', { type: Boolean, default: true })
const windEnabled = defineModel('windEnabled', { type: Boolean, default: true })
const wind = defineModel('wind', { type: Number, default: 20 })
const characterSelection = defineModel('characterSelection', { type: String, default: 'preset:male' })
const characterPrompt = defineModel('characterPrompt', { type: String, default: '' })

const timeText = computed(() => formatClockParts(time.value).text)
const tabs = [
  { id: 'environment', label: '环境' },
  { id: 'world', label: '世界' },
  { id: 'character', label: '角色' },
]

function onImportChange(event) {
  const file = event?.target?.files?.[0] || null
  emit('import-character', file)
  if (event?.target) event.target.value = ''
}

function onKeydown(event) {
  if (props.open && event.key === 'Escape') emit('update:open', false)
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <section v-if="open" class="sd" role="dialog" aria-label="场景设置">
    <header class="sd__head">
      <div class="sd__tabs" role="tablist" aria-label="场景设置分页">
        <button
          v-for="item in tabs"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="tab === item.id"
          :class="{ active: tab === item.id }"
          @click="tab = item.id"
        >{{ item.label }}</button>
      </div>
      <button type="button" class="sd__close" aria-label="关闭场景设置" @click="emit('update:open', false)">×</button>
    </header>

    <div class="sd__body">
      <template v-if="tab === 'environment'">
        <div class="sd__section-title">环境</div>
        <label class="sd__toggle">
          <input v-model="timeEnabled" type="checkbox" @change="emit('update-environment')">
          <span>时间系统</span>
          <b>{{ timeEnabled ? '开启' : '关闭' }}</b>
        </label>
        <label class="sd__field">
          <span>当前时间 <b>{{ timeText }}</b></span>
          <input v-model.number="time" type="range" min="0" max="24" step="0.25" :disabled="!timeEnabled" @input="emit('update-environment')">
        </label>

        <label class="sd__toggle">
          <input v-model="weatherEnabled" type="checkbox" @change="emit('update-environment')">
          <span>天气总开关</span>
          <b>{{ weatherEnabled ? '开启' : '关闭' }}</b>
        </label>
        <label class="sd__field">
          <span>天气模式</span>
          <select v-model="weather" :disabled="!weatherEnabled" @change="emit('apply-weather-mode')">
            <option v-for="(mode, key) in weatherModes" :key="key" :value="key">{{ mode.label }}</option>
          </select>
        </label>
        <label class="sd__field">
          <span>{{ weatherIntensityLabel }} <b>{{ weatherIntensity }}%</b></span>
          <input v-model.number="weatherIntensity" type="range" min="0" max="100" step="5" :disabled="!weatherEnabled" @input="emit('apply-weather-mode')">
        </label>

        <label class="sd__toggle">
          <input v-model="artificialLightingEnabled" type="checkbox" @change="emit('update-environment')">
          <span>人工灯光总开关</span>
          <b>{{ artificialLightingEnabled ? '开启' : '关闭' }}</b>
        </label>
        <label class="sd__toggle">
          <input v-model="windEnabled" type="checkbox" @change="emit('update-environment')">
          <span>风力系统</span>
          <b>{{ windEnabled ? '开启' : '关闭' }}</b>
        </label>
        <label class="sd__field">
          <span>风速 <b>{{ wind }}%</b></span>
          <input v-model.number="wind" type="range" min="0" max="100" step="5" :disabled="!windEnabled" @input="emit('update-environment')">
        </label>
      </template>

      <template v-else-if="tab === 'world'">
        <div class="sd__section-title">世界</div>
        <div class="sd__stat">
          <span>当前世界尺寸</span>
          <strong>{{ worldSizeText }}</strong>
        </div>
        <div class="sd__stat">
          <span>地块数量</span>
          <strong>{{ chunkCount }} 块{{ isReferenceCampusScene ? '（参考底景 + 扩建）' : '' }}</strong>
        </div>
        <div class="sd__stat">
          <span>场景模型</span>
          <strong>{{ modelCount }} 个</strong>
        </div>
        <div class="sd__actions">
          <button type="button" class="sd__btn primary" @click="emit('open-chunks')">地块管理</button>
          <button type="button" class="sd__btn" @click="emit('open-publish')">发布…</button>
        </div>
        <div class="sd__info">
          <p>底景为校园参考数据 v2（与首页一致，1 世界单位 = 1 m；参考数据，非测绘）。</p>
          <p v-if="referenceCampusStatusText">{{ referenceCampusStatusText }}</p>
          <p>沙盒模型、环境与协作快照叠加在参考校园之上；底景按 5×3 粗粒度区域（约 320×337 m/块，共 15 块）覆盖约 1600 × 1010 m 校园。地块管理中点击地块边缘的「+」可单块扩建周边空地块（只增加空间，不移动已有内容）；选中地块可回收，但地块内有玩家、模型或碰撞占用时会拒绝并列出占用者；锚点地块受保护。</p>
        </div>
      </template>

      <template v-else>
        <div class="sd__section-title">玩家角色</div>
        <label class="sd__field">
          <span>人物选择</span>
          <select v-model="characterSelection" :disabled="characterBusy" @change="emit('apply-character')">
            <option v-for="option in playerPresetOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            <option v-if="hasSavedCharacter" value="saved">已保存的人物</option>
          </select>
        </label>
        <div class="sd__command">
          <input v-model="characterPrompt" :disabled="characterBusy" placeholder="描述要生成的玩家角色" @keydown.enter="emit('generate-character')">
          <button type="button" class="sd__btn primary" :disabled="characterBusy || !characterPrompt.trim()" @click="emit('generate-character')">{{ characterBusy ? '生成中' : 'AI 生成角色' }}</button>
        </div>
        <label class="sd__file">
          <span>导入 GLB</span>
          <input type="file" accept=".glb,model/gltf-binary" :disabled="characterBusy" @change="onImportChange">
        </label>
        <div class="sd__actions sd__actions--wrap">
          <button type="button" class="sd__btn" :disabled="characterBusy" @click="emit('save-character')">保存人物</button>
          <button type="button" class="sd__btn" :disabled="characterBusy" @click="emit('restore-character')">恢复已保存人物</button>
          <button type="button" class="sd__btn" :disabled="characterBusy" @click="emit('restore-default-character')">恢复默认角色</button>
          <button type="button" class="sd__btn danger" :disabled="characterBusy" @click="emit('clear-character')">删除人物存档</button>
        </div>
        <p class="sd__note">人物模型单独存档：保存 / 恢复 / 删除不影响沙盒场景；生成或导入的角色会自动保存。</p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.sd { display: flex; flex-direction: column; max-height: min(76dvh, 640px); overflow: hidden; border: 1px solid rgba(15, 42, 34, 0.12); border-radius: 16px; color: var(--ws-ink, #0f2a22); background: #fdfcf8; box-shadow: 0 22px 56px rgba(4, 18, 13, 0.3); font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif; font-size: 13px; }
.sd__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px 0 14px; border-bottom: 1px solid rgba(15, 42, 34, 0.1); }
.sd__tabs { display: flex; gap: 16px; }
.sd__tabs button { position: relative; padding: 7px 2px 10px; border: 0; color: var(--ws-ink-dim, #6f8679); background: transparent; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; }
.sd__tabs button:hover { color: var(--ws-ink, #0f2a22); }
.sd__tabs button.active { color: var(--ws-ink, #0f2a22); }
.sd__tabs button.active::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: var(--ws-mint-strong, #35c99b); }
.sd__close { width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft, #4c665a); background: transparent; cursor: pointer; font-size: 20px; line-height: 1; }
.sd__close:hover { background: rgba(15, 42, 34, 0.07); }
.sd__body { min-height: 0; overflow-y: auto; padding: 14px 16px 18px; display: grid; gap: 11px; scrollbar-width: thin; scrollbar-color: rgba(15, 42, 34, 0.24) transparent; }
.sd__body::-webkit-scrollbar { width: 8px; }
.sd__body::-webkit-scrollbar-thumb { background: rgba(15, 42, 34, 0.2); border-radius: 8px; }
.sd__section-title { color: var(--ws-ink-soft, #4c665a); font-size: 12px; font-weight: 700; letter-spacing: 0.5px; }
.sd__toggle { display: flex; align-items: center; gap: 8px; color: var(--ws-ink, #0f2a22); font-size: 13px; cursor: pointer; }
.sd__toggle input { width: 15px; height: 15px; accent-color: #1f9d78; }
.sd__toggle b { margin-left: auto; color: var(--ws-ink-soft, #4c665a); font-size: 12px; font-weight: 500; }
.sd__field { display: grid; gap: 7px; color: var(--ws-ink-soft, #4c665a); font-size: 12px; }
.sd__field > span { display: flex; justify-content: space-between; gap: 8px; }
.sd__field b { color: var(--ws-ink, #0f2a22); font-variant-numeric: tabular-nums; }
.sd__field input[type="range"] { width: 100%; accent-color: #1f9d78; }
.sd__field select, .sd__command input { height: 34px; padding: 0 10px; box-sizing: border-box; border: 1px solid rgba(15, 42, 34, 0.16); border-radius: 9px; outline: none; color: var(--ws-ink, #0f2a22); background: #ffffff; font: inherit; font-size: 13px; }
.sd__field select:focus-visible, .sd__command input:focus-visible { border-color: var(--ws-mint-strong, #35c99b); box-shadow: 0 0 0 3px rgba(53, 201, 155, 0.15); }
.sd__field select:disabled, .sd__command input:disabled { background: #f1f0ea; color: #89988f; }
.sd__stat { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid rgba(15, 42, 34, 0.1); border-radius: 10px; background: #f4f3ed; font-size: 12px; }
.sd__stat span { color: var(--ws-ink-dim, #6f8679); }
.sd__stat strong { color: var(--ws-ink, #0f2a22); font-size: 13px; font-variant-numeric: tabular-nums; text-align: right; }
.sd__actions { display: flex; gap: 8px; }
.sd__actions--wrap { flex-wrap: wrap; }
.sd__btn { flex: 1; min-width: 96px; height: 34px; padding: 0 12px; border: 1px solid rgba(15, 42, 34, 0.16); border-radius: 9px; color: var(--ws-ink, #0f2a22); background: #ffffff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; }
.sd__btn:hover:not(:disabled) { border-color: rgba(15, 42, 34, 0.3); background: #f4f3ed; }
.sd__btn.primary { border-color: transparent; color: #073b2e; background: var(--ws-mint, #7ff0c8); }
.sd__btn.primary:hover:not(:disabled) { filter: brightness(1.04); background: var(--ws-mint, #7ff0c8); }
.sd__btn.danger { color: #a53c28; border-color: #efc2b8; }
.sd__btn.danger:hover:not(:disabled) { background: #fff0ec; }
.sd__btn:disabled { opacity: 0.45; cursor: not-allowed; }
.sd__info { display: grid; gap: 7px; padding: 11px 12px; border-radius: 10px; background: #eef4f0; color: var(--ws-ink-soft, #4c665a); font-size: 12px; line-height: 1.65; }
.sd__info p { margin: 0; }
.sd__command { display: flex; gap: 7px; }
.sd__command input { flex: 1; min-width: 0; }
.sd__command .sd__btn { flex: none; min-width: 0; }
.sd__file { display: grid; gap: 6px; color: var(--ws-ink-soft, #4c665a); font-size: 12px; }
.sd__file input { width: 100%; box-sizing: border-box; padding: 6px; border: 1px solid rgba(15, 42, 34, 0.16); border-radius: 9px; color: var(--ws-ink-soft, #4c665a); background: #ffffff; font: inherit; font-size: 12px; }
.sd__file input::file-selector-button { margin-right: 8px; padding: 4px 9px; border: 1px solid rgba(15, 42, 34, 0.16); border-radius: 7px; color: var(--ws-ink, #0f2a22); background: #f4f3ed; cursor: pointer; font: inherit; font-size: 12px; }
.sd__note { margin: 0; color: var(--ws-ink-dim, #6f8679); font-size: 12px; line-height: 1.6; }
@media (pointer: coarse), (max-width: 640px) {
  .sd__close { width: 40px; height: 40px; }
  .sd__tabs { gap: 12px; }
  .sd__tabs button { min-height: 42px; padding: 8px 4px 10px; }
  .sd__btn { min-height: 42px; }
  .sd__field select, .sd__command input { min-height: 42px; font-size: 16px; }
  .sd__toggle { min-height: 36px; }
}
</style>
