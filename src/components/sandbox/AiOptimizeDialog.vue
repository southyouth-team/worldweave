<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  feature: { type: Object, default: null },
  initialMode: { type: String, default: '' },
  initialInstruction: { type: String, default: '' },
  initialStaged: { type: Boolean, default: true },
  initialImageDataUrl: { type: String, default: '' },
  initialImageName: { type: String, default: '' },
})
const emit = defineEmits(['cancel', 'start'])

const mode = ref('recreate')
const instruction = ref('')
const staged = ref(true)
const imageDataUrl = ref('')
const imageName = ref('')
const imageError = ref('')
const fileInput = ref(null)

const MAX_IMAGE_BYTES = 10 * 1024 * 1024

function resetFromProps() {
  const feature = props.feature || {}
  const preferRefine = props.initialMode === 'refine' && feature.canRefine
  mode.value = preferRefine ? 'refine' : 'recreate'
  instruction.value = props.initialInstruction || ''
  staged.value = props.initialStaged !== false
  imageDataUrl.value = props.initialImageDataUrl || ''
  imageName.value = props.initialImageName || ''
  imageError.value = ''
  if (fileInput.value) fileInput.value.value = ''
}

watch(() => props.open, value => {
  if (value) resetFromProps()
}, { immediate: true })

function chooseMode(next) {
  if (next === 'refine' && !props.feature?.canRefine) return
  mode.value = next
}

function chooseImage() {
  if (imageError.value) imageError.value = ''
  fileInput.value?.click()
}

function onImageChange(event) {
  const file = event?.target?.files?.[0]
  imageError.value = ''
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    imageError.value = '参考图仅支持 PNG、JPG 或 WebP'
    event.target.value = ''
    return
  }
  if (file.size > MAX_IMAGE_BYTES) {
    imageError.value = '参考图不能超过 10 MB'
    event.target.value = ''
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    imageDataUrl.value = String(reader.result || '')
    imageName.value = file.name || '参考图'
  }
  reader.onerror = () => { imageError.value = '参考图读取失败' }
  reader.readAsDataURL(file)
}

function removeImage() {
  imageDataUrl.value = ''
  imageName.value = ''
  imageError.value = ''
  if (fileInput.value) fileInput.value.value = ''
}

function cancel() {
  emit('cancel')
}

function start() {
  if (!props.feature?.featureId) return
  if (mode.value === 'refine' && !props.feature.canRefine) return
  emit('start', {
    featureId: props.feature.featureId,
    mode: mode.value,
    instruction: instruction.value.trim(),
    staged: staged.value,
    referenceImageDataUrl: imageDataUrl.value,
    referenceImageName: imageName.value,
  })
}

function onKeydown(event) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    cancel()
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div v-if="open && feature" class="aod" @click.self="cancel">
    <section class="aod__card" role="dialog" aria-modal="true" aria-labelledby="aod-title">
      <header class="aod__head">
        <div>
          <h2 id="aod-title">AI 优化</h2>
          <p>{{ feature.name }} · 参考底景建筑</p>
        </div>
        <button type="button" class="aod__close" aria-label="关闭 AI 优化弹窗" @click="cancel">×</button>
      </header>

      <div class="aod__body">
        <div class="aod__constraint">
          <span class="aod__pin" aria-hidden="true"></span>
          <span>占地约 {{ feature.footprintText }} · 位置固定 · 生成结果自动对齐占地</span>
        </div>

        <fieldset class="aod__section">
          <legend>优化方式</legend>
          <div class="aod__modes">
            <button
              type="button"
              class="aod__mode"
              :class="{ active: mode === 'refine', disabled: !feature.canRefine }"
              :disabled="!feature.canRefine"
              :aria-pressed="mode === 'refine'"
              @click="chooseMode('refine')"
            >
              <span class="aod__radio" aria-hidden="true"></span>
              <span class="aod__mode-text">
                <strong>优化当前模型</strong>
                <small v-if="feature.canRefine">保留现有形体与组件，按补充要求局部改进</small>
                <small v-else class="aod__disabled-note">该建筑还没有可编辑模型，请先重做整个模型</small>
              </span>
            </button>
            <button
              type="button"
              class="aod__mode"
              :class="{ active: mode === 'recreate' }"
              :aria-pressed="mode === 'recreate'"
              @click="chooseMode('recreate')"
            >
              <span class="aod__radio" aria-hidden="true"></span>
              <span class="aod__mode-text">
                <strong>重做整个模型</strong>
                <small>按参考资料与占地重新生成一版</small>
              </span>
            </button>
          </div>
        </fieldset>

        <label class="aod__section">
          <span class="aod__label">补充要求（可选）</span>
          <textarea
            v-model="instruction"
            rows="3"
            placeholder="例如：屋顶改为坡屋顶，外墙换成米色，正面入口加雨棚…"
          ></textarea>
        </label>

        <div class="aod__upload-row">
          <input
            ref="fileInput"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            class="aod__file"
            @change="onImageChange"
          >
          <button type="button" class="aod__upload" @click="chooseImage">上传参考图</button>
          <div v-if="imageDataUrl" class="aod__image-chip">
            <img :src="imageDataUrl" :alt="imageName || '参考图'">
            <span>{{ imageName || '参考图' }}</span>
            <button type="button" aria-label="移除参考图" @click="removeImage">×</button>
          </div>
          <span v-else class="aod__upload-hint">可选 · PNG / JPG / WebP ≤ 10 MB</span>
        </div>
        <p v-if="imageError" class="aod__error" role="alert">{{ imageError }}</p>

        <div class="aod__staged" :class="{ disabled: mode === 'refine' }">
          <div>
            <strong>分阶段生成</strong>
            <small v-if="mode === 'refine'">局部优化为单次请求；分阶段仅用于「重做整个模型」</small>
            <small v-else>体块 → 结构 → 材质，更准但更慢</small>
          </div>
          <button
            type="button"
            class="aod__switch"
            :class="{ on: staged && mode !== 'refine' }"
            role="switch"
            :aria-checked="staged && mode !== 'refine'"
            :disabled="mode === 'refine'"
            aria-label="分阶段生成"
            @click="staged = !staged"
          ><span></span></button>
        </div>

        <p class="aod__hint">开始后将转入后台任务，可继续编辑其他内容；完成后先预览对比，再决定是否应用到场景。</p>
      </div>

      <footer class="aod__foot">
        <button type="button" class="aod__cancel" @click="cancel">取消</button>
        <button type="button" class="aod__start" @click="start">开始生成</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.aod { position: fixed; z-index: 60; inset: 0; display: grid; place-items: center; padding: 20px; background: rgba(4, 18, 13, 0.56); backdrop-filter: blur(3px); }
.aod__card { width: min(620px, 100%); max-height: calc(100dvh - 40px); box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; border: 1px solid rgba(15, 42, 34, 0.1); border-radius: 18px; color: var(--ws-ink, #0f2a22); background: #fdfcf8; box-shadow: 0 28px 80px rgba(3, 16, 11, 0.36); font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif; font-size: 13px; }
.aod__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 20px 24px 16px; border-bottom: 1px solid rgba(15, 42, 34, 0.1); }
.aod__head h2 { margin: 0; font-size: 21px; font-weight: 700; letter-spacing: 0.3px; }
.aod__head p { margin: 5px 0 0; color: var(--ws-ink-soft, #4c665a); font-size: 13px; }
.aod__close { width: 30px; height: 30px; flex: none; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft, #4c665a); background: transparent; cursor: pointer; font-size: 22px; line-height: 1; }
.aod__close:hover { background: rgba(15, 42, 34, 0.07); }
.aod__body { min-height: 0; overflow-y: auto; padding: 18px 24px 8px; display: grid; gap: 16px; }
.aod__constraint { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 10px; color: #1a5f4b; background: #e7f8f1; font-size: 13px; line-height: 1.5; }
.aod__pin { width: 9px; height: 9px; flex: none; border: 2px solid #1f9d78; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); }
.aod__section { margin: 0; padding: 0; border: 0; display: grid; gap: 8px; }
.aod__section legend, .aod__label { padding: 0; color: var(--ws-ink, #0f2a22); font-size: 13px; font-weight: 700; }
.aod__modes { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.aod__mode { display: flex; align-items: flex-start; gap: 10px; padding: 14px; border: 1px solid rgba(15, 42, 34, 0.16); border-radius: 12px; color: var(--ws-ink, #0f2a22); background: #ffffff; cursor: pointer; font: inherit; text-align: left; transition: border-color 0.15s, background 0.15s, box-shadow 0.15s; }
.aod__mode:hover:not(:disabled) { border-color: rgba(31, 157, 120, 0.5); }
.aod__mode.active { border-color: var(--ws-mint-strong, #35c99b); background: #effbf6; box-shadow: inset 0 0 0 1px var(--ws-mint-strong, #35c99b); }
.aod__mode.disabled, .aod__mode:disabled { opacity: 0.55; cursor: not-allowed; background: #f3f2ed; }
.aod__radio { width: 17px; height: 17px; flex: none; margin-top: 1px; border: 1.5px solid #9cb0a6; border-radius: 50%; background: #fff; box-sizing: border-box; }
.aod__mode.active .aod__radio { border: 5px solid #1f9d78; }
.aod__mode-text { display: grid; gap: 4px; min-width: 0; }
.aod__mode-text strong { font-size: 14px; font-weight: 700; }
.aod__mode-text small { color: var(--ws-ink-soft, #4c665a); font-size: 12px; line-height: 1.5; }
.aod__mode-text .aod__disabled-note { color: #96653a; }
.aod textarea { width: 100%; box-sizing: border-box; padding: 11px 12px; border: 1px solid rgba(15, 42, 34, 0.16); border-radius: 10px; outline: none; color: var(--ws-ink, #0f2a22); background: #ffffff; font: inherit; font-size: 13px; line-height: 1.6; resize: vertical; }
.aod textarea::placeholder { color: #93a59c; }
.aod textarea:focus-visible { border-color: var(--ws-mint-strong, #35c99b); box-shadow: 0 0 0 3px rgba(53, 201, 155, 0.16); }
.aod__upload-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.aod__file { display: none; }
.aod__upload { height: 34px; padding: 0 14px; border: 1px solid rgba(15, 42, 34, 0.18); border-radius: 9px; color: var(--ws-ink, #0f2a22); background: #ffffff; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; }
.aod__upload:hover { border-color: var(--ws-mint-strong, #35c99b); background: #f1fbf7; }
.aod__upload-hint { color: var(--ws-ink-dim, #6f8679); font-size: 12px; }
.aod__image-chip { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; padding: 4px 6px 4px 4px; border: 1px solid rgba(15, 42, 34, 0.12); border-radius: 9px; background: #f4f3ed; font-size: 12px; }
.aod__image-chip img { width: 30px; height: 30px; border-radius: 6px; object-fit: cover; display: block; }
.aod__image-chip span { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.aod__image-chip button { width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px; color: var(--ws-ink-soft, #4c665a); background: transparent; cursor: pointer; font-size: 15px; line-height: 1; }
.aod__image-chip button:hover { background: rgba(15, 42, 34, 0.08); }
.aod__error { margin: -8px 0 0; color: #a53c28; font-size: 12px; }
.aod__staged { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.aod__staged strong { display: block; font-size: 13px; font-weight: 700; }
.aod__staged small { display: block; margin-top: 2px; color: var(--ws-ink-soft, #4c665a); font-size: 12px; }
.aod__switch { position: relative; width: 42px; height: 24px; flex: none; padding: 0; border: 0; border-radius: 999px; background: #c9d3ce; cursor: pointer; transition: background 0.15s; }
.aod__switch span { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #ffffff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2); transition: transform 0.15s; }
.aod__switch.on { background: var(--ws-mint-strong, #35c99b); }
.aod__switch.on span { transform: translateX(18px); }
.aod__switch:disabled { opacity: 0.5; cursor: not-allowed; }
.aod__staged.disabled small { color: var(--ws-ink-dim, #6f8679); }
.aod__hint { margin: 0; padding: 11px 12px; border-radius: 10px; color: #2f5a4c; background: #eef6f2; font-size: 12px; line-height: 1.65; }
.aod__foot { display: flex; justify-content: flex-end; gap: 10px; padding: 14px 24px 18px; border-top: 1px solid rgba(15, 42, 34, 0.1); }
.aod__foot button { height: 38px; padding: 0 18px; border-radius: 10px; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; }
.aod__cancel { border: 1px solid rgba(15, 42, 34, 0.18); color: var(--ws-ink, #0f2a22); background: #ffffff; }
.aod__cancel:hover { background: #f4f3ed; }
.aod__start { border: 0; color: #073b2e; background: var(--ws-mint, #7ff0c8); font-weight: 700; box-shadow: 0 8px 18px rgba(53, 201, 155, 0.2); }
.aod__start:hover { filter: brightness(1.04); }
@media (max-width: 620px) {
  .aod__modes { grid-template-columns: 1fr; }
  .aod__head, .aod__body, .aod__foot { padding-left: 16px; padding-right: 16px; }
}
</style>
