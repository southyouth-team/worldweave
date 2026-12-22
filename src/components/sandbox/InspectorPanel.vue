<script setup>
defineProps({
  modelInfo: { type: Object, default: null },
  readonlyFeature: { type: Object, default: null },
  assetLibraryBusy: { type: Boolean, default: false },
})
const emit = defineEmits([
  'close',
  'close-feature',
  'ai-optimize',
  'edit-model',
  'reselect',
  'precision',
  'road-endpoints',
  'archive',
  'duplicate',
  'delete',
])

function runMore(action, event) {
  emit(action)
  const details = event?.currentTarget?.closest?.('details')
  if (details) details.open = false
}
</script>

<template>
  <aside class="ip" aria-label="检查器">
    <template v-if="readonlyFeature">
      <header class="ip__top">
        <span class="ip__tag">已选中底景要素 · 只读</span>
        <button type="button" class="ip__close" aria-label="取消选择底景要素" @click="emit('close-feature')">×</button>
      </header>
      <h2 class="ip__name">{{ readonlyFeature.name || readonlyFeature.featureId }}</h2>
      <dl class="ip__fields">
        <div>
          <dt>类型</dt>
          <dd>{{ readonlyFeature.typeLabel || readonlyFeature.objectType || '底景要素' }}</dd>
        </div>
        <div v-if="readonlyFeature.kind">
          <dt>kind</dt>
          <dd>{{ readonlyFeature.kind }}</dd>
        </div>
        <div>
          <dt>Feature ID</dt>
          <dd>{{ readonlyFeature.featureId }}</dd>
        </div>
        <div v-if="readonlyFeature.confidence">
          <dt>置信度</dt>
          <dd>{{ readonlyFeature.confidence }}<small v-if="readonlyFeature.sourceConfidence">（源 {{ readonlyFeature.sourceConfidence }}）</small></dd>
        </div>
        <div v-if="readonlyFeature.pendingConfirmation">
          <dt>待确认</dt>
          <dd>是（源数据待确认）</dd>
        </div>
      </dl>
      <div v-if="readonlyFeature.metrics" class="ip__metrics">
        <span v-if="readonlyFeature.metrics.areaM2 != null">占地约 {{ readonlyFeature.metrics.areaM2 }} m²</span>
        <span v-if="readonlyFeature.metrics.widthM != null">宽 {{ readonlyFeature.metrics.widthM }} m</span>
        <span v-if="readonlyFeature.metrics.lengthM != null">长 {{ readonlyFeature.metrics.lengthM }} m</span>
        <span v-if="readonlyFeature.metrics.heightM != null">高 {{ readonlyFeature.metrics.heightM }} m</span>
        <span v-if="readonlyFeature.metrics.floors != null">{{ readonlyFeature.metrics.floors }} 层</span>
        <span v-if="readonlyFeature.metrics.crownRadiusM != null">冠幅半径 {{ readonlyFeature.metrics.crownRadiusM }} m</span>
        <span v-if="readonlyFeature.metrics.treeHeightM != null">树高 {{ readonlyFeature.metrics.treeHeightM }} m</span>
      </div>
      <p v-if="readonlyFeature.description" class="ip__desc">{{ readonlyFeature.description }}</p>
      <p v-else-if="readonlyFeature.pendingConfirmation" class="ip__desc">该要素源数据标记为待确认。</p>
      <p class="ip__note">参考数据 · 非测绘 · 底景只读，不可编辑</p>
    </template>

    <template v-else-if="modelInfo">
      <header class="ip__top">
        <span class="ip__tag">{{ modelInfo.tagLabel }}</span>
        <button type="button" class="ip__close" aria-label="取消选择模型" @click="emit('close')">×</button>
      </header>
      <h2 class="ip__name">{{ modelInfo.name }}</h2>
      <p v-if="modelInfo.glbNote" class="ip__note ip__glb-note">{{ modelInfo.glbNote }}</p>

      <dl class="ip__fields">
        <div v-for="field in modelInfo.fields" :key="field.label">
          <dt>{{ field.label }}</dt>
          <dd>{{ field.value }}</dd>
        </div>
      </dl>

      <p v-if="modelInfo.protected" class="ip__protected">
        该模型已发布到首页。这里的修改会保存在共享工作区，首页仍显示已发布版本，需要重新提交发布审核后才会更新。
      </p>

      <button
        type="button"
        class="ip__ai"
        :disabled="!modelInfo.canOptimize"
        :title="modelInfo.canOptimize ? '打开 AI 优化确认弹窗，配置后转入后台任务' : (modelInfo.aiDisabledReason || '仅参考底景建筑支持 AI 优化')"
        @click="emit('ai-optimize')"
      >✦ AI 优化</button>

      <div class="ip__actions">
        <button
          type="button"
          :disabled="!modelInfo.canEdit"
          :title="modelInfo.canEdit ? '打开程序化模型编辑工作台' : (modelInfo.editDisabledReason || '该模型没有可编辑的程序化源码')"
          @click="emit('edit-model')"
        >编辑模型</button>
        <details class="ip__more">
          <summary>更多 ⋯</summary>
          <div class="ip__menu">
            <button type="button" @click="runMore('reselect', $event)">重新选址</button>
            <button type="button" @click="runMore('precision', $event)">精细调整</button>
            <button type="button" :disabled="!modelInfo.isRoad" :title="modelInfo.isRoad ? '' : '仅道路支持端点编辑'" @click="runMore('road-endpoints', $event)">道路端点</button>
            <button
              type="button"
              :disabled="!modelInfo.canArchive || assetLibraryBusy"
              :title="modelInfo.canArchive ? '把这个模型存入服务端资产库' : (modelInfo.archiveDisabledReason || '内置素材或旧版本地模型没有可入库的源码')"
              @click="runMore('archive', $event)"
            >{{ assetLibraryBusy ? '处理中…' : '存入资产库' }}</button>
            <button type="button" @click="runMore('duplicate', $event)">复制</button>
            <button type="button" class="danger" @click="runMore('delete', $event)">删除</button>
          </div>
        </details>
      </div>

      <p v-if="modelInfo.error" class="ip__error" role="alert">{{ modelInfo.error }}</p>

      <details v-if="modelInfo.referenceInfo" class="ip__reference">
        <summary>参考信息</summary>
        <dl class="ip__ref-fields">
          <div><dt>Feature ID</dt><dd>{{ modelInfo.referenceInfo.featureId }}</dd></div>
          <div v-if="modelInfo.referenceInfo.kind"><dt>kind</dt><dd>{{ modelInfo.referenceInfo.kind }}</dd></div>
          <div v-if="modelInfo.referenceInfo.confidence">
            <dt>置信度</dt>
            <dd>{{ modelInfo.referenceInfo.confidence }}<small v-if="modelInfo.referenceInfo.sourceConfidence">（源 {{ modelInfo.referenceInfo.sourceConfidence }}）</small></dd>
          </div>
          <div v-if="modelInfo.referenceInfo.pendingConfirmation">
            <dt>待确认</dt>
            <dd>是（源数据待确认）</dd>
          </div>
        </dl>
        <div v-if="modelInfo.referenceInfo.metrics" class="ip__metrics">
          <span v-if="modelInfo.referenceInfo.metrics.areaM2 != null">占地约 {{ modelInfo.referenceInfo.metrics.areaM2 }} m²</span>
          <span v-if="modelInfo.referenceInfo.metrics.widthM != null">宽 {{ modelInfo.referenceInfo.metrics.widthM }} m</span>
          <span v-if="modelInfo.referenceInfo.metrics.lengthM != null">长 {{ modelInfo.referenceInfo.metrics.lengthM }} m</span>
          <span v-if="modelInfo.referenceInfo.metrics.heightM != null">高 {{ modelInfo.referenceInfo.metrics.heightM }} m</span>
          <span v-if="modelInfo.referenceInfo.metrics.floors != null">{{ modelInfo.referenceInfo.metrics.floors }} 层</span>
        </div>
        <p v-if="modelInfo.referenceInfo.description" class="ip__desc">{{ modelInfo.referenceInfo.description }}</p>
        <p v-else-if="modelInfo.referenceInfo.pendingConfirmation" class="ip__desc">该参考要素源数据标记为待确认。</p>
        <p class="ip__note">参考数据（非测绘），仅展示，不影响模型编辑与保存。</p>
      </details>
    </template>

    <template v-else>
      <div class="ip__empty">
        <span class="ip__empty-mark" aria-hidden="true"></span>
        <strong>选择一个场景对象</strong>
        <p>点击场景里的建筑、道路或树木，或从左侧「场景资源」列表中选择。选中后可在这里 AI 优化、编辑模型或调整位置。</p>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.ip {
  height: 100%;
  box-sizing: border-box;
  overflow-y: auto;
  padding: 18px 18px 24px;
  color: var(--ws-ink, #0f2a22);
  background: var(--ws-paper, #fbfaf4);
  border-left: 1px solid var(--ws-line, rgba(15, 42, 34, 0.12));
  font-size: 13px;
  line-height: 1.55;
  scrollbar-width: thin;
  scrollbar-color: rgba(15, 42, 34, 0.24) transparent;
}
.ip::-webkit-scrollbar { width: 8px; }
.ip::-webkit-scrollbar-thumb { background: rgba(15, 42, 34, 0.22); border-radius: 8px; }
.ip__top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ip__tag { display: inline-flex; align-items: center; max-width: 100%; padding: 4px 10px; border-radius: 8px; color: #1a5f4b; background: #e3f7ef; font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ip__close { width: 28px; height: 28px; flex: none; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft, #4c665a); background: transparent; cursor: pointer; font-size: 20px; line-height: 1; }
.ip__close:hover { background: rgba(15, 42, 34, 0.07); color: var(--ws-ink, #0f2a22); }
.ip__name { margin: 12px 0 14px; color: var(--ws-ink, #0f2a22); font-size: 20px; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; }
.ip__fields { display: grid; gap: 10px; margin: 0 0 16px; padding: 14px 0; border-top: 1px solid var(--ws-line, rgba(15, 42, 34, 0.12)); border-bottom: 1px solid var(--ws-line, rgba(15, 42, 34, 0.12)); }
.ip__fields > div { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; }
.ip__fields dt { flex: none; color: var(--ws-ink-dim, #6f8679); font-size: 12px; }
.ip__fields dd { margin: 0; color: var(--ws-ink, #0f2a22); font-size: 13px; font-weight: 600; text-align: right; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.ip__fields small, .ip__ref-fields small { color: var(--ws-ink-dim, #6f8679); font-size: 11px; font-weight: 400; }
.ip__metrics { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0; }
.ip__metrics span { padding: 3px 8px; border-radius: 8px; color: var(--ws-ink-soft, #4c665a); background: rgba(15, 42, 34, 0.06); font-size: 12px; font-variant-numeric: tabular-nums; }
.ip__desc { margin: 10px 0 0; color: var(--ws-ink-soft, #4c665a); font-size: 12px; line-height: 1.65; overflow-wrap: anywhere; }
.ip__note { margin: 10px 0 0; color: #8a661f; font-size: 12px; line-height: 1.5; }
.ip__protected { margin: 0 0 12px; padding: 10px 11px; border: 1px solid #ead8a8; border-radius: 10px; color: #72530d; background: #fff8e3; font-size: 12px; line-height: 1.55; }
.ip__glb-note { margin: 0 0 12px; padding: 8px 10px; border-radius: 9px; background: #f3f6f4; }
.ip__ai { width: 100%; height: 42px; border: 0; border-radius: 11px; color: #073b2e; background: var(--ws-mint, #7ff0c8); cursor: pointer; font: inherit; font-size: 14px; font-weight: 700; letter-spacing: 0.2px; box-shadow: 0 8px 18px rgba(53, 201, 155, 0.2); transition: filter 0.15s, transform 0.15s; }
.ip__ai:hover:not(:disabled) { filter: brightness(1.04); transform: translateY(-1px); }
.ip__ai:disabled { color: #5d7168; background: #e6ebe7; box-shadow: none; cursor: not-allowed; }
.ip__actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
.ip__actions > button, .ip__more > summary { display: flex; align-items: center; justify-content: center; height: 36px; box-sizing: border-box; border: 1px solid var(--ws-line, rgba(15, 42, 34, 0.14)); border-radius: 10px; color: var(--ws-ink, #0f2a22); background: #ffffff; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; list-style: none; }
.ip__actions > button:hover:not(:disabled), .ip__more > summary:hover { border-color: rgba(15, 42, 34, 0.3); background: #f5f4ee; }
.ip__actions > button:disabled { opacity: 0.42; cursor: not-allowed; }
.ip__more { position: relative; }
.ip__more > summary::-webkit-details-marker { display: none; }
.ip__more[open] > summary { border-color: var(--ws-mint-strong, #35c99b); background: #effbf6; }
.ip__menu { position: absolute; z-index: 5; top: calc(100% + 6px); right: 0; left: 0; display: grid; gap: 2px; min-width: 168px; padding: 6px; border: 1px solid var(--ws-line, rgba(15, 42, 34, 0.14)); border-radius: 12px; background: #ffffff; box-shadow: 0 16px 36px rgba(8, 28, 20, 0.18); }
.ip__menu button { width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; color: var(--ws-ink, #0f2a22); background: transparent; cursor: pointer; font: inherit; font-size: 12px; text-align: left; white-space: nowrap; }
.ip__menu button:hover:not(:disabled) { background: #f0f4f1; }
.ip__menu button:disabled { opacity: 0.4; cursor: not-allowed; }
.ip__menu button.danger { color: #a53c28; }
.ip__menu button.danger:hover { background: #fdeeea; }
.ip__error { margin: 12px 0 0; padding: 10px 11px; border: 1px solid #efc2b8; border-radius: 10px; color: #8c2f20; background: #fff0ec; font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.ip__reference { margin-top: 16px; padding: 11px 12px; border: 1px solid var(--ws-line, rgba(15, 42, 34, 0.12)); border-radius: 12px; background: #f5f4ee; }
.ip__reference > summary { color: var(--ws-ink, #0f2a22); cursor: pointer; font-size: 12px; font-weight: 700; }
.ip__ref-fields { display: grid; gap: 6px; margin: 10px 0 0; }
.ip__ref-fields > div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.ip__ref-fields dt { flex: none; color: var(--ws-ink-dim, #6f8679); font-size: 12px; }
.ip__ref-fields dd { margin: 0; color: var(--ws-ink, #0f2a22); font-size: 12px; text-align: right; overflow-wrap: anywhere; }
.ip__empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 64px 10px 0; color: var(--ws-ink-dim, #6f8679); text-align: center; }
.ip__empty-mark { width: 36px; height: 36px; border: 2px dashed #b8c7bf; border-radius: 10px; transform: rotate(12deg); }
.ip__empty strong { color: var(--ws-ink, #0f2a22); font-size: 15px; }
.ip__empty p { margin: 0; font-size: 12px; line-height: 1.7; }
@media (pointer: coarse), (max-width: 900px) {
  .ip__close { width: 40px; height: 40px; }
  .ip__ai { min-height: 46px; height: auto; padding: 10px 12px; }
  .ip__actions > button, .ip__more > summary { min-height: 44px; height: auto; padding: 8px 10px; }
  .ip__menu button { min-height: 40px; font-size: 13px; }
  .ip__reference > summary { min-height: 36px; display: flex; align-items: center; }
}
</style>
