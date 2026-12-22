<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  AI_SETTINGS_PURPOSES,
  buildAiSettingsPayload,
  createAiSettingsClient,
  createAiSettingsForm,
  describeEffectiveSource,
  hasAiSettingsPayload,
} from '../ai/aiSettings.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  apiBase: { type: String, default: '' },
  devUserId: { type: String, default: '' },
})
const emit = defineEmits(['close'])

const status = ref(null)
const loading = ref(false)
const saving = ref(false)
const clearing = ref(false)
const errorMessage = ref('')
const notice = ref('')
const form = reactive(createAiSettingsForm(null))

const SECTIONS = [
  {
    key: 'vision',
    title: '文本 / 视觉模型',
    description: '用于模型生成与修改、识图、建筑参数设计、视觉质检和全局 AI 助手。',
    urlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: '例如 deepseek-chat / gpt-4o-mini',
    defaultHint: '留空则使用站点默认的视觉/文本模型配置。',
  },
  {
    key: 'image',
    title: '图像生成模型（可选）',
    description: '用于 AI 图片生成。留空则使用站点默认；只配置文本/视觉模型时，图像生成仍使用站点默认，不会复用你的对话模型。',
    urlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: '例如 gpt-image-2',
    defaultHint: '可选：留空则使用站点默认的图像生成配置。',
  },
]

const busy = computed(() => loading.value || saving.value || clearing.value)
const client = () => createAiSettingsClient({
  baseUrl: props.apiBase || undefined,
  devUserId: props.devUserId || '',
})

function sourceFor(purpose) {
  return describeEffectiveSource(status.value, purpose)
}

function applyStatus(next) {
  status.value = next || null
  const fresh = createAiSettingsForm(next)
  for (const purpose of AI_SETTINGS_PURPOSES) {
    form[purpose].apiKey = ''
    form[purpose].baseUrl = fresh[purpose].baseUrl
    form[purpose].model = fresh[purpose].model
  }
}

function clearSensitiveInputs() {
  for (const purpose of AI_SETTINGS_PURPOSES) {
    form[purpose].apiKey = ''
  }
}

async function loadStatus() {
  loading.value = true
  errorMessage.value = ''
  notice.value = ''
  try {
    applyStatus(await client().getSettings())
  } catch (error) {
    errorMessage.value = error?.message || '读取 AI 设置失败'
  } finally {
    loading.value = false
  }
}

async function saveSettings() {
  if (busy.value) return
  errorMessage.value = ''
  notice.value = ''
  const payload = buildAiSettingsPayload(form, status.value)
  if (!hasAiSettingsPayload(payload)) {
    errorMessage.value = '请至少填写一种模型的配置信息（首次配置需要填写 API Key、Base URL 和模型名）'
    return
  }
  saving.value = true
  try {
    applyStatus(await client().saveSettings(payload))
    notice.value = '已保存。后续对应类别的 AI 请求将优先使用你的配置。'
  } catch (error) {
    errorMessage.value = error?.message || '保存 AI 设置失败'
  } finally {
    saving.value = false
  }
}

async function clearGroup(purpose) {
  if (busy.value) return
  const meta = SECTIONS.find(item => item.key === purpose)
  errorMessage.value = ''
  notice.value = ''
  clearing.value = true
  try {
    applyStatus(await client().saveSettings({ [purpose]: null }))
    notice.value = (meta?.title || '该类别') + '的个人配置已清除，将使用站点默认。'
  } catch (error) {
    errorMessage.value = error?.message || '清除配置失败'
  } finally {
    clearing.value = false
  }
}

async function clearAllSettings() {
  if (busy.value) return
  errorMessage.value = ''
  notice.value = ''
  clearing.value = true
  try {
    applyStatus(await client().clearSettings())
    notice.value = '已清除全部个人 AI 配置，后续将使用站点默认配置。'
  } catch (error) {
    errorMessage.value = error?.message || '清除 AI 设置失败'
  } finally {
    clearing.value = false
  }
}

function closeDialog() {
  if (saving.value || clearing.value) return
  clearSensitiveInputs()
  emit('close')
}

function onKeydown(event) {
  if (props.open && event.key === 'Escape') closeDialog()
}

watch(() => props.open, async (open) => {
  if (open) {
    await loadStatus()
  } else {
    clearSensitiveInputs()
    errorMessage.value = ''
    notice.value = ''
  }
})

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div v-if="open" class="ai-settings-backdrop" @click.self="closeDialog">
    <section class="ai-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="ai-settings-title">
      <header class="ai-settings-head">
        <div>
          <h2 id="ai-settings-title">AI 设置</h2>
          <p>使用你自己的 AI API Key，避免所有生成与修改都消耗站点统一额度。</p>
        </div>
        <button type="button" class="ai-settings-close" aria-label="关闭 AI 设置" :disabled="saving || clearing" @click="closeDialog">×</button>
      </header>

      <div class="ai-settings-body">
        <p class="ai-settings-security">
          凭证只保存在服务端并加密存储，不写入浏览器本地存储，仅当前账号可见；API Key 不会回显，只显示掩码。
          配置后对应类别的 AI 请求优先使用你的凭证，未配置的类别继续使用站点默认。
        </p>

        <p v-if="loading" class="ai-settings-hint" role="status">正在读取 AI 设置…</p>

        <template v-else>
          <section v-for="section in SECTIONS" :key="section.key" class="ai-settings-section">
            <div class="ai-settings-section-head">
              <div>
                <h3>{{ section.title }}</h3>
                <p>{{ section.description }}</p>
              </div>
              <span
                class="ai-settings-source"
                :class="'is-' + sourceFor(section.key).key"
              >当前生效：{{ sourceFor(section.key).label }}</span>
            </div>

            <p v-if="status?.[section.key]?.configured && status[section.key].apiKeyMasked" class="ai-settings-masked">
              已保存密钥：<code>{{ status[section.key].apiKeyMasked }}</code>
              <button
                type="button"
                class="ai-settings-link-danger"
                :disabled="busy"
                @click="clearGroup(section.key)"
              >清除此组配置</button>
            </p>
            <p v-else-if="status && !status.siteDefaults?.[section.key]" class="ai-settings-hint">
              站点未提供该用途的默认配置，请填写你自己的凭证或联系管理员。
            </p>
            <p v-else class="ai-settings-hint">{{ section.defaultHint }}</p>

            <div class="ai-settings-fields">
              <label class="ai-settings-field">
                <span>API Key</span>
                <input
                  v-model="form[section.key].apiKey"
                  type="password"
                  autocomplete="new-password"
                  spellcheck="false"
                  :placeholder="status?.[section.key]?.configured ? '已保存密钥（留空则保持不变）' : '请输入 API Key'"
                  :disabled="busy"
                >
              </label>
              <label class="ai-settings-field">
                <span>Base URL</span>
                <input
                  v-model="form[section.key].baseUrl"
                  type="url"
                  autocomplete="off"
                  spellcheck="false"
                  :placeholder="section.urlPlaceholder"
                  :disabled="busy"
                >
              </label>
              <label class="ai-settings-field">
                <span>模型名</span>
                <input
                  v-model="form[section.key].model"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  :placeholder="section.modelPlaceholder"
                  :disabled="busy"
                >
              </label>
            </div>
          </section>

          <p v-if="errorMessage" class="ai-settings-message is-error" role="alert">{{ errorMessage }}</p>
          <p v-else-if="notice" class="ai-settings-message is-success" role="status">{{ notice }}</p>
          <p v-if="saving" class="ai-settings-hint" role="status">正在保存…</p>
          <p v-else-if="clearing" class="ai-settings-hint" role="status">正在清除…</p>
        </template>
      </div>

      <footer class="ai-settings-foot">
        <button
          type="button"
          class="ai-settings-btn is-danger"
          :disabled="busy || !(status?.vision?.configured || status?.image?.configured)"
          @click="clearAllSettings"
        >清除全部配置</button>
        <div class="ai-settings-foot-right">
          <button type="button" class="ai-settings-btn" :disabled="saving || clearing" @click="closeDialog">关闭</button>
          <button
            type="button"
            class="ai-settings-btn is-primary"
            :disabled="busy"
            @click="saveSettings"
          >{{ saving ? '保存中…' : '保存配置' }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.ai-settings-backdrop {
  position: fixed;
  z-index: 120;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(4, 18, 13, 0.56);
  backdrop-filter: blur(3px);
}
.ai-settings-dialog {
  width: min(680px, 100%);
  max-height: calc(100dvh - 40px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgba(15, 42, 34, 0.14);
  border-radius: 18px;
  color: #0f2a22;
  background: #fdfcf8;
  box-shadow: 0 28px 80px rgba(3, 16, 11, 0.36);
  font-size: 13px;
}
.ai-settings-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 22px 14px;
  border-bottom: 1px solid rgba(15, 42, 34, 0.12);
}
.ai-settings-head h2 { margin: 0; font-size: 19px; font-weight: 700; }
.ai-settings-head p { margin: 4px 0 0; color: #4c665a; font-size: 12px; line-height: 1.5; }
.ai-settings-close {
  width: 30px;
  height: 30px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 8px;
  color: #4c665a;
  background: transparent;
  cursor: pointer;
  font-size: 21px;
  line-height: 1;
}
.ai-settings-close:hover:not(:disabled) { background: rgba(15, 42, 34, 0.07); }
.ai-settings-body {
  min-height: 0;
  overflow-y: auto;
  padding: 16px 22px 18px;
  display: grid;
  gap: 14px;
}
.ai-settings-security {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid rgba(53, 201, 155, 0.28);
  border-radius: 10px;
  color: #31594b;
  background: rgba(227, 247, 239, 0.7);
  font-size: 12px;
  line-height: 1.65;
}
.ai-settings-section {
  display: grid;
  gap: 10px;
  padding: 14px;
  border: 1px solid rgba(15, 42, 34, 0.12);
  border-radius: 14px;
  background: #fbfaf4;
}
.ai-settings-section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.ai-settings-section-head h3 { margin: 0; font-size: 14px; font-weight: 700; }
.ai-settings-section-head p { margin: 4px 0 0; color: #4c665a; font-size: 12px; line-height: 1.55; }
.ai-settings-source {
  flex: none;
  padding: 4px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid transparent;
}
.ai-settings-source.is-user { color: #0d5e45; background: #d9f5e9; border-color: rgba(53, 201, 155, 0.4); }
.ai-settings-source.is-site { color: #4b544b; background: #eceee8; border-color: rgba(15, 42, 34, 0.14); }
.ai-settings-source.is-none { color: #8a4a2a; background: #fbe9dd; border-color: rgba(194, 85, 60, 0.32); }
.ai-settings-masked {
  margin: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  color: #4c665a;
  font-size: 12px;
}
.ai-settings-masked code {
  padding: 2px 6px;
  border-radius: 6px;
  background: #eef4f0;
  color: #0f2a22;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.ai-settings-link-danger {
  padding: 0;
  border: 0;
  background: transparent;
  color: #b0472f;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
}
.ai-settings-link-danger:disabled { opacity: 0.5; cursor: not-allowed; }
.ai-settings-hint { margin: 0; color: #6f8679; font-size: 12px; line-height: 1.55; }
.ai-settings-fields {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.ai-settings-field { display: grid; gap: 5px; min-width: 0; }
.ai-settings-field span { color: #31594b; font-size: 12px; font-weight: 600; }
.ai-settings-field input {
  width: 100%;
  min-width: 0;
  height: 36px;
  padding: 0 10px;
  border: 1px solid rgba(15, 42, 34, 0.18);
  border-radius: 9px;
  color: #0f2a22;
  background: #ffffff;
  font: inherit;
  font-size: 12px;
  outline: none;
}
.ai-settings-field input:focus { border-color: #35c99b; box-shadow: 0 0 0 3px rgba(53, 201, 155, 0.18); }
.ai-settings-field input:disabled { background: #f1f2ed; color: #7e9586; }
.ai-settings-message {
  margin: 0;
  padding: 9px 12px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.5;
}
.ai-settings-message.is-error { color: #98341f; background: #fdece6; border: 1px solid rgba(194, 85, 60, 0.3); }
.ai-settings-message.is-success { color: #0d5e45; background: #e3f7ef; border: 1px solid rgba(53, 201, 155, 0.35); }
.ai-settings-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 22px 16px;
  border-top: 1px solid rgba(15, 42, 34, 0.12);
}
.ai-settings-foot-right { display: flex; align-items: center; gap: 8px; }
.ai-settings-btn {
  height: 34px;
  padding: 0 13px;
  border: 1px solid rgba(15, 42, 34, 0.18);
  border-radius: 9px;
  color: #0f2a22;
  background: #ffffff;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.ai-settings-btn:hover:not(:disabled) { background: #eef4f0; }
.ai-settings-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.ai-settings-btn.is-primary { border-color: #0f5a45; color: #ffffff; background: #0f5a45; }
.ai-settings-btn.is-primary:hover:not(:disabled) { background: #0b4636; }
.ai-settings-btn.is-danger { color: #b0472f; border-color: rgba(194, 85, 60, 0.34); background: #fff8f5; }
.ai-settings-btn.is-danger:hover:not(:disabled) { background: #fdece6; }
@media (max-width: 640px) {
  .ai-settings-backdrop { padding: 12px; }
  .ai-settings-dialog { max-height: calc(100dvh - 24px); border-radius: 14px; }
  .ai-settings-head { padding: 14px 16px 12px; }
  .ai-settings-body { padding: 14px 16px; }
  .ai-settings-foot { padding: 12px 16px 14px; flex-wrap: wrap; }
  .ai-settings-fields { grid-template-columns: 1fr; }
  .ai-settings-section-head { flex-direction: column; }
}
</style>
