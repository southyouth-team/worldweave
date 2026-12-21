<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  REFERENCE_CATEGORY_DEFS,
  countResourceItems,
  filterResourceItems,
  groupResourceItems,
} from './editorUx.js'

const props = defineProps({
  items: { type: Array, default: () => [] },
  selectedId: { type: String, default: '' },
  selectedFeatureId: { type: String, default: '' },
  activeTab: { type: String, default: 'reference' },
})
const emit = defineEmits(['select', 'add-model', 'update:activeTab'])

const ROW_HEIGHT = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 44 : 36
const OVERSCAN = 6

const tab = ref(props.activeTab === 'mine' ? 'mine' : 'reference')
const query = ref('')
const activeCategory = ref('all')
const collapsed = ref(new Set())
const listEl = ref(null)
const scrollTop = ref(0)
const viewportHeight = ref(420)
let resizeObserver = null

watch(() => props.activeTab, value => {
  const next = value === 'mine' ? 'mine' : 'reference'
  if (next !== tab.value) tab.value = next
})
watch(tab, value => {
  emit('update:activeTab', value)
  activeCategory.value = 'all'
  scrollTop.value = 0
  if (listEl.value) listEl.value.scrollTop = 0
})

const scopeCounts = computed(() => countResourceItems(props.items, tab.value))
const categories = computed(() => REFERENCE_CATEGORY_DEFS
  .filter(def => def.id !== 'all' && def.id !== 'custom')
  .concat(scopeCounts.value.custom ? [REFERENCE_CATEGORY_DEFS.find(def => def.id === 'custom')] : []))
const filteredItems = computed(() => filterResourceItems(props.items, {
  scope: tab.value,
  category: activeCategory.value,
  query: query.value,
}))
const groups = computed(() => groupResourceItems(filteredItems.value))
const rows = computed(() => {
  const result = []
  for (const group of groups.value) {
    const isCollapsed = collapsed.value.has(group.category)
    result.push({
      type: 'group',
      key: 'group:' + group.category,
      category: group.category,
      label: group.label,
      count: group.items.length,
      collapsed: isCollapsed,
    })
    if (isCollapsed) continue
    for (const item of group.items) result.push({ type: 'item', key: 'item:' + item.id, item })
  }
  return result
})
const totalHeight = computed(() => rows.value.length * ROW_HEIGHT)
const startIndex = computed(() => Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN))
const visibleCount = computed(() => Math.ceil(viewportHeight.value / ROW_HEIGHT) + OVERSCAN * 2)
const visibleRows = computed(() => rows.value
  .slice(startIndex.value, startIndex.value + visibleCount.value)
  .map((row, index) => ({ ...row, style: { transform: `translateY(${(startIndex.value + index) * ROW_HEIGHT}px)` } })))

function toggleGroup(category) {
  const next = new Set(collapsed.value)
  if (next.has(category)) next.delete(category)
  else next.add(category)
  collapsed.value = next
  if (listEl.value) listEl.value.scrollTop = 0
  scrollTop.value = 0
}

function onScroll(event) {
  scrollTop.value = event.target.scrollTop
}

function selectItem(item) {
  if (!item) return
  emit('select', item)
}

function selectCategory(id) {
  activeCategory.value = id
  if (listEl.value) listEl.value.scrollTop = 0
  scrollTop.value = 0
}

function updateViewportHeight() {
  if (listEl.value) viewportHeight.value = Math.max(120, listEl.value.clientHeight)
}

function scrollSelectedIntoView() {
  if (!props.selectedId) return
  const index = rows.value.findIndex(row => row.type === 'item' && row.item.id === props.selectedId)
  if (index < 0 || !listEl.value) return
  const top = index * ROW_HEIGHT
  const bottom = top + ROW_HEIGHT
  const viewTop = listEl.value.scrollTop
  const viewBottom = viewTop + listEl.value.clientHeight
  if (top < viewTop) listEl.value.scrollTop = top
  else if (bottom > viewBottom) listEl.value.scrollTop = bottom - listEl.value.clientHeight
  scrollTop.value = listEl.value.scrollTop
}

watch(() => props.selectedId, () => {
  void nextTick(scrollSelectedIntoView)
})

onMounted(() => {
  updateViewportHeight()
  if (typeof ResizeObserver !== 'undefined' && listEl.value) {
    resizeObserver = new ResizeObserver(updateViewportHeight)
    resizeObserver.observe(listEl.value)
  }
})
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <aside class="sr" aria-label="场景资源" :style="{ '--sr-row-h': ROW_HEIGHT + 'px' }">
    <header class="sr__head">
      <h1>场景资源</h1>
      <span class="sr__count" :title="`当前显示 ${filteredItems.length} / ${scopeCounts.all || 0} 个模型`">{{ scopeCounts.all || 0 }}</span>
    </header>

    <label class="sr__search">
      <span class="sr__search-icon" aria-hidden="true"></span>
      <input
        v-model="query"
        type="search"
        placeholder="搜索建筑、道路、树木或 featureId…"
        aria-label="搜索场景资源"
      >
      <button v-if="query" type="button" class="sr__search-clear" aria-label="清空搜索" @click="query = ''">×</button>
    </label>

    <div class="sr__chips" role="group" aria-label="资源类型筛选">
      <button
        type="button"
        :class="{ active: activeCategory === 'all' }"
        :aria-pressed="activeCategory === 'all'"
        @click="selectCategory('all')"
      >全部 <b>{{ scopeCounts.all || 0 }}</b></button>
      <button
        v-for="def in categories"
        :key="def.id"
        type="button"
        :class="{ active: activeCategory === def.id }"
        :aria-pressed="activeCategory === def.id"
        :disabled="!(scopeCounts[def.id] || 0)"
        @click="selectCategory(def.id)"
      >{{ def.label }} <b>{{ scopeCounts[def.id] || 0 }}</b></button>
    </div>

    <div class="sr__tabs" role="tablist" aria-label="资源来源">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'reference'"
        :class="{ active: tab === 'reference' }"
        @click="tab = 'reference'"
      >参考底景</button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'mine'"
        :class="{ active: tab === 'mine' }"
        @click="tab = 'mine'"
      >我的模型</button>
    </div>

    <div
      ref="listEl"
      class="sr__list"
      role="listbox"
      aria-label="场景模型列表"
      @scroll.passive="onScroll"
    >
      <div v-if="!filteredItems.length" class="sr__empty">
        <strong>{{ tab === 'mine' ? '还没有我的模型' : '没有匹配的场景资源' }}</strong>
        <span v-if="tab === 'mine'">场景里还没有自定义或 AI 改造的模型，点击下方「添加模型」开始创建。</span>
        <span v-else>换一个关键词或类型筛选试试。</span>
      </div>
      <div v-else class="sr__spacer" :style="{ height: totalHeight + 'px' }">
        <template v-for="row in visibleRows" :key="row.key">
          <button
            v-if="row.type === 'group'"
            type="button"
            class="sr__group"
            :style="row.style"
            :aria-expanded="!row.collapsed"
            @click="toggleGroup(row.category)"
          >
            <span class="sr__chevron" :class="{ collapsed: row.collapsed }" aria-hidden="true"></span>
            <span class="sr__group-label">{{ row.label }} · {{ row.count }}</span>
          </button>
          <button
            v-else
            type="button"
            role="option"
            class="sr__row"
            :class="{ active: row.item.id === selectedId || (row.item.featureId && row.item.featureId === selectedFeatureId && !selectedId) }"
            :style="row.style"
            :aria-selected="row.item.id === selectedId"
            :title="row.item.referenceName || row.item.name"
            @click="selectItem(row.item)"
          >
            <span class="sr__dot" :data-category="row.item.category" aria-hidden="true"></span>
            <span class="sr__row-text">
              <span class="sr__row-name">{{ row.item.name }}</span>
              <span v-if="row.item.isMine && tab === 'reference'" class="sr__row-sub">已改造</span>
            </span>
            <span v-if="row.item.id === selectedId" class="sr__selected-chip">已选中</span>
          </button>
        </template>
      </div>
    </div>

    <footer class="sr__foot">
      <button type="button" class="sr__add" @click="emit('add-model')">＋ 添加模型</button>
    </footer>
  </aside>
</template>

<style scoped>
.sr {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  padding: 16px 14px 12px;
  box-sizing: border-box;
  color: var(--ws-chalk, #f2efe3);
  background: var(--ws-pine-900, #0f2a22);
  border-right: 1px solid var(--ws-line-dark, rgba(242, 239, 227, 0.14));
  font-size: 12px;
}
.sr__head { display: flex; align-items: center; justify-content: space-between; padding: 0 2px 12px; }
.sr__head h1 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: 0.4px; }
.sr__count { padding: 2px 8px; border-radius: 999px; color: var(--ws-mint, #7ff0c8); background: rgba(127, 240, 200, 0.12); font-size: 12px; font-variant-numeric: tabular-nums; }
.sr__search { position: relative; display: flex; align-items: center; margin-bottom: 10px; }
.sr__search-icon { position: absolute; left: 11px; width: 11px; height: 11px; border: 1.6px solid var(--ws-sage, #a9b8a6); border-radius: 50%; pointer-events: none; }
.sr__search-icon::after { content: ''; position: absolute; right: -5px; bottom: -4px; width: 5px; height: 1.6px; background: var(--ws-sage, #a9b8a6); transform: rotate(45deg); }
.sr__search input { width: 100%; height: 36px; padding: 0 32px 0 30px; box-sizing: border-box; border: 1px solid var(--ws-line-dark, rgba(242, 239, 227, 0.16)); border-radius: 10px; outline: none; color: var(--ws-chalk, #f2efe3); background: rgba(255, 255, 255, 0.05); font: inherit; font-size: 12px; }
.sr__search input::placeholder { color: var(--ws-sage-dim, #7e9586); }
.sr__search input:focus-visible { outline: 2px solid var(--ws-mint, #7ff0c8); outline-offset: 1px; }
.sr__search-clear { position: absolute; right: 5px; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; color: var(--ws-sage, #a9b8a6); background: transparent; cursor: pointer; font-size: 15px; line-height: 1; }
.sr__chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.sr__chips button { display: inline-flex; align-items: center; gap: 4px; padding: 4px 9px; border: 1px solid var(--ws-line-dark, rgba(242, 239, 227, 0.16)); border-radius: 999px; color: var(--ws-sage, #a9b8a6); background: transparent; cursor: pointer; font: inherit; font-size: 12px; white-space: nowrap; transition: background 0.15s, color 0.15s, border-color 0.15s; }
.sr__chips button b { font-weight: 500; opacity: 0.86; font-variant-numeric: tabular-nums; }
.sr__chips button:hover:not(:disabled) { color: var(--ws-chalk, #f2efe3); border-color: rgba(242, 239, 227, 0.3); }
.sr__chips button.active { color: #0b2a21; background: var(--ws-mint, #7ff0c8); border-color: var(--ws-mint, #7ff0c8); }
.sr__chips button:disabled { opacity: 0.36; cursor: default; }
.sr__tabs { display: flex; gap: 18px; padding: 0 2px; border-bottom: 1px solid var(--ws-line-dark, rgba(242, 239, 227, 0.14)); }
.sr__tabs button { position: relative; padding: 8px 0 9px; border: 0; color: var(--ws-sage-dim, #7e9586); background: transparent; cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; }
.sr__tabs button:hover { color: var(--ws-chalk, #f2efe3); }
.sr__tabs button.active { color: var(--ws-mint, #7ff0c8); }
.sr__tabs button.active::after { content: ''; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: var(--ws-mint, #7ff0c8); }
.sr__list { position: relative; flex: 1; min-height: 120px; margin: 6px -4px 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--ws-pine-700, #1f4a3d) transparent; }
.sr__list::-webkit-scrollbar { width: 8px; }
.sr__list::-webkit-scrollbar-thumb { background: var(--ws-pine-700, #1f4a3d); border-radius: 8px; }
.sr__spacer { position: relative; }
.sr__group,
.sr__row { position: absolute; left: 4px; right: 4px; top: 0; height: var(--sr-row-h, 36px); box-sizing: border-box; display: flex; align-items: center; width: calc(100% - 8px); border: 0; border-radius: 8px; color: var(--ws-sage, #a9b8a6); background: transparent; cursor: pointer; font: inherit; text-align: left; }
.sr__group { gap: 6px; padding: 0 8px; font-size: 12px; font-weight: 600; color: var(--ws-sage-dim, #7e9586); }
.sr__group:hover { color: var(--ws-chalk, #f2efe3); }
.sr__chevron { width: 7px; height: 7px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(45deg) translate(-1px, -1px); transition: transform 0.15s; }
.sr__chevron.collapsed { transform: rotate(-45deg); }
.sr__row { gap: 9px; padding: 0 8px; color: var(--ws-chalk, #f2efe3); font-size: 13px; transition: background 0.12s; }
.sr__row:hover { background: rgba(255, 255, 255, 0.06); }
.sr__row.active { background: rgba(127, 240, 200, 0.16); color: #ffffff; box-shadow: inset 2px 0 0 var(--ws-mint, #7ff0c8); }
.sr__dot { width: 8px; height: 8px; flex: none; border-radius: 2px; background: #9fb8a6; transform: rotate(45deg); }
.sr__dot[data-category="building"] { background: #f0a37f; }
.sr__dot[data-category="road"] { background: #b8c4cc; }
.sr__dot[data-category="water"] { background: #74c5e8; }
.sr__dot[data-category="green"] { background: #7fcf8d; }
.sr__dot[data-category="sports"] { background: #e7c56a; }
.sr__dot[data-category="plaza"] { background: #d6b6f0; }
.sr__dot[data-category="tree"] { background: #54b076; }
.sr__dot[data-category="custom"] { background: #7ff0c8; }
.sr__row-text { display: flex; align-items: baseline; gap: 6px; min-width: 0; flex: 1; }
.sr__row-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sr__row-sub { flex: none; color: var(--ws-sage-dim, #7e9586); font-size: 11px; }
.sr__selected-chip { flex: none; padding: 1px 7px; border-radius: 5px; color: #0b2a21; background: var(--ws-mint, #7ff0c8); font-size: 11px; font-weight: 700; }
.sr__empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 34px 18px; color: var(--ws-sage-dim, #7e9586); text-align: center; line-height: 1.6; }
.sr__empty strong { color: var(--ws-chalk, #f2efe3); font-size: 13px; }
.sr__foot { flex: none; padding-top: 10px; }
.sr__add { width: 100%; height: 38px; border: 1px solid var(--ws-line-dark, rgba(242, 239, 227, 0.18)); border-radius: 10px; color: var(--ws-chalk, #f2efe3); background: rgba(255, 255, 255, 0.04); cursor: pointer; font: inherit; font-size: 13px; font-weight: 600; transition: background 0.15s, border-color 0.15s; }
.sr__add:hover { border-color: var(--ws-mint, #7ff0c8); color: var(--ws-mint, #7ff0c8); background: rgba(127, 240, 200, 0.08); }
@media (pointer: coarse), (max-width: 900px) {
  .sr__search input { height: 42px; font-size: 16px; }
  .sr__search-clear { width: 36px; height: 36px; }
  .sr__chips button { min-height: 34px; padding: 6px 10px; }
  .sr__tabs button { min-height: 42px; }
  .sr__add { height: 44px; }
}
</style>
