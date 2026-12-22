/**
 * Plan-first structured blueprint for procedural Three.js model generation.
 *
 * The blueprint is a machine-checkable JSON contract produced before any code
 * is written. Validation is intentionally strict and deterministic; callers feed
 * concrete validation errors back to the model for a bounded retry.
 */
import { PROCEDURAL_STYLE_PRESETS, normalizeProceduralStylePreset, type ProceduralStylePreset } from './procedural-model-style';

export type ProceduralBlueprintKind = 'building' | 'object' | 'character' | 'mixed';

export type ProceduralBlueprintVector3 = { x: number; y: number; z: number };
export type ProceduralBlueprintSize = { width: number; height: number; depth: number };

export type ProceduralBlueprintPart = {
  id: string;
  name: string;
  role: string;
  shape?: string;
  position?: ProceduralBlueprintVector3;
  size?: ProceduralBlueprintSize;
  material?: string;
  collision?: 'required' | 'none';
};

export type ProceduralBlueprintMaterial = {
  id: string;
  name: string;
  color?: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  transparent?: boolean;
  emissive?: string;
  emissiveIntensity?: number;
};

export type ProceduralBlueprint = {
  version: 1;
  subject: string;
  objectType?: string;
  kind: ProceduralBlueprintKind;
  stylePreset: ProceduralStylePreset;
  dimensions: ProceduralBlueprintSize;
  footprint:
    | { type: 'rect'; width: number; depth: number }
    | { type: 'polygon'; points: Array<{ x: number; z: number }> };
  levels?: number;
  parts: ProceduralBlueprintPart[];
  materials: ProceduralBlueprintMaterial[];
  features: string[];
  collisionIntent?: { mode?: string; notes?: string };
};

export const PROCEDURAL_BLUEPRINT_KINDS: readonly ProceduralBlueprintKind[] = ['building', 'object', 'character', 'mixed'];
export const PROCEDURAL_BLUEPRINT_MAX_PARTS = 48;
export const PROCEDURAL_BLUEPRINT_MAX_MATERIALS = 16;
export const PROCEDURAL_BLUEPRINT_MAX_FEATURES = 48;

const BLUEPRINT_PART_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const BLUEPRINT_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export const PROCEDURAL_BLUEPRINT_CONTRACT: readonly string[] = [
  'You are a structural planner for procedural Three.js reconstruction. Analyze the user request, optional structured reference analysis and optional reference image, then return ONLY one JSON object. Do not return code, Markdown or explanations.',
  'JSON schema: {"version":1,"subject":string,"kind":"building"|"object"|"character"|"mixed","stylePreset":"realistic"|"stylized"|"lowpoly","dimensions":{"width":number,"height":number,"depth":number},"footprint":{"type":"rect","width":number,"depth":number} OR {"type":"polygon","points":[{"x":number,"z":number},...]},"levels":integer(optional),"parts":[{"id":string,"name":string,"role":string,"shape":string(optional),"position":{"x":number,"y":number,"z":number}(optional),"size":{"width":number,"height":number,"depth":number}(optional),"material":string(optional,must reference a material id),"collision":"required"|"none"(optional)}],"materials":[{"id":string,"name":string,"color":"#rrggbb"(optional),"roughness":0..1(optional),"metalness":0..1(optional),"opacity":0.05..1(optional),"transparent":boolean(optional),"emissive":"#rrggbb"(optional)}],"features":[string,...],"collisionIntent":{"mode":string,"notes":string}(optional)}.',
  'All dimensions are in meters. The model stands on y=0 and is centered near the X/Z origin.',
  'If the user request or footprint constraint contains a footprint polygon, use footprint.type="polygon" with exactly those vertices (local X/Z meters) and keep every part inside it. Otherwise use footprint.type="rect" with the intended width and depth.',
  'parts must list identity-defining structural components such as walls, window bands, doors, roof, parapet, cornice, entrance canopy, steps and signs, 3-48 entries with stable lowercase ids (letters/digits/underscore/hyphen only). Each part id becomes a stable componentId in the generated code. Parts named in the plan must physically exist and be visible in the final model.',
  'parts.position is the part center in meters relative to the model origin (y=0 is ground); parts.size is the approximate bounding size in meters. Keep all coordinates inside the footprint bounds and vertical range 0..dimensions.height.',
  'materials must list the visible material regions, 1-16 entries with stable ids. Use realistic PBR values: color hex, roughness 0..1, metalness 0..1, opacity only for transmissive glass/water. Each part may reference one material id.',
  'features must list identity-defining details that must appear in the final model, 3-48 entries.',
  'Keep the plan internally consistent: footprint matches dimensions, part sizes add up to the overall dimensions, levels matches floors, and part materials reference declared material ids.',
  'Return JSON only.',
];

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteMeter(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function finiteNumber(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function slugifyId(value: string, fallback: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 56);
  return slug || fallback;
}

function describeVectorProblem(input: unknown, label: string, min: number, max: number): string | null {
  if (!isRecord(input)) return label + ' 必须是 {x,y,z} 对象';
  for (const axis of ['x', 'y', 'z'] as const) {
    const value = finiteNumber(input[axis]);
    if (value === null || value < min || value > max) {
      return label + '.' + axis + ' 必须是 ' + min + '–' + max + ' 之间的数值';
    }
  }
  return null;
}

function polygonArea(points: Array<{ x: number; z: number }>): number {
  let total = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    total += current.x * next.z - next.x * current.z;
  }
  return Math.abs(total) / 2;
}

function footprintExtents(blueprint: Pick<ProceduralBlueprint, 'dimensions' | 'footprint'>): { minX: number; maxX: number; minZ: number; maxZ: number } {
  if (blueprint.footprint.type === 'polygon') {
    const xs = blueprint.footprint.points.map(point => point.x);
    const zs = blueprint.footprint.points.map(point => point.z);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  }
  const halfW = blueprint.footprint.width / 2;
  const halfD = blueprint.footprint.depth / 2;
  return { minX: -halfW, maxX: halfW, minZ: -halfD, maxZ: halfD };
}

/** Validate raw blueprint JSON and return the normalized blueprint, or throw-free errors. */
export function validateProceduralBlueprint(
  input: unknown,
  defaults: { stylePreset?: ProceduralStylePreset; objectType?: string } = {},
): { blueprint: ProceduralBlueprint | null; error: string | null } {
  const problem = describeProceduralBlueprintProblem(input);
  if (problem) return { blueprint: null, error: problem };
  const raw = input as Record<string, any>;
  const styleRaw = raw.stylePreset ?? raw.style;
  const stylePreset = styleRaw !== undefined
    ? normalizeProceduralStylePreset(styleRaw, 'stylized')
    : normalizeProceduralStylePreset(defaults.stylePreset, 'stylized');

  const dimensions: ProceduralBlueprintSize = {
    width: Number(raw.dimensions.width),
    height: Number(raw.dimensions.height),
    depth: Number(raw.dimensions.depth),
  };
  const footprint: ProceduralBlueprint['footprint'] = raw.footprint.type === 'polygon'
    ? {
        type: 'polygon',
        points: raw.footprint.points.map((point: any) => ({ x: Number(point.x), z: Number(point.z) })),
      }
    : { type: 'rect', width: Number(raw.footprint.width), depth: Number(raw.footprint.depth) };

  const materials: ProceduralBlueprintMaterial[] = [];
  const usedMaterialIds = new Set<string>();
  raw.materials.forEach((material: any, index: number) => {
    const name = cleanText(material.name, 80);
    const explicitId = cleanText(material.id, 64);
    let id = explicitId || slugifyId(name, 'material-' + (index + 1));
    if (!explicitId) {
      let suffix = 2;
      const base = id;
      while (usedMaterialIds.has(id)) id = base + '-' + suffix++;
    }
    usedMaterialIds.add(id);
    const color = typeof material.color === 'string' && BLUEPRINT_COLOR_PATTERN.test(material.color.trim())
      ? material.color.trim().toLowerCase()
      : undefined;
    const normalized: ProceduralBlueprintMaterial = { id, name };
    if (color) normalized.color = color;
    if (material.roughness !== undefined) normalized.roughness = Number(material.roughness);
    if (material.metalness !== undefined) normalized.metalness = Number(material.metalness);
    if (material.opacity !== undefined) normalized.opacity = Number(material.opacity);
    if (material.transparent !== undefined) normalized.transparent = Boolean(material.transparent);
    if (material.emissive !== undefined && typeof material.emissive === 'string') normalized.emissive = material.emissive.trim().toLowerCase();
    if (material.emissiveIntensity !== undefined) normalized.emissiveIntensity = Number(material.emissiveIntensity);
    materials.push(normalized);
  });

  const materialAlias = new Map<string, string>();
  materials.forEach(material => {
    materialAlias.set(material.id.toLowerCase(), material.id);
    materialAlias.set(material.name.toLowerCase(), material.id);
  });

  const parts: ProceduralBlueprintPart[] = raw.parts.map((part: any) => {
    const role = cleanText(part.role, 120);
    const name = cleanText(part.name, 120) || role;
    const normalized: ProceduralBlueprintPart = { id: String(part.id).trim(), name, role };
    if (typeof part.shape === 'string' && part.shape.trim()) normalized.shape = part.shape.trim().slice(0, 40);
    if (isRecord(part.position)) {
      normalized.position = {
        x: Number(part.position.x),
        y: Number(part.position.y),
        z: Number(part.position.z),
      };
    }
    if (isRecord(part.size)) {
      normalized.size = {
        width: Number(part.size.width),
        height: Number(part.size.height),
        depth: Number(part.size.depth),
      };
    } else if (isRecord(part.dimensions)) {
      normalized.size = {
        width: Number(part.dimensions.width),
        height: Number(part.dimensions.height),
        depth: Number(part.dimensions.depth),
      };
    }
    if (part.material !== undefined && part.material !== null && part.material !== '') {
      const resolved = materialAlias.get(String(part.material).trim().toLowerCase());
      if (resolved) normalized.material = resolved;
    }
    if (part.collision === 'required' || part.collision === 'none') normalized.collision = part.collision;
    return normalized;
  });

  const collisionIntent = isRecord(raw.collisionIntent)
    ? {
        ...(typeof raw.collisionIntent.mode === 'string' && raw.collisionIntent.mode.trim()
          ? { mode: raw.collisionIntent.mode.trim().slice(0, 80) } : {}),
        ...(typeof raw.collisionIntent.notes === 'string' && raw.collisionIntent.notes.trim()
          ? { notes: raw.collisionIntent.notes.trim().slice(0, 400) } : {}),
      }
    : undefined;

  return {
    blueprint: {
      version: 1,
      subject: cleanText(raw.subject, 160),
      ...(cleanText(raw.objectType, 80) || cleanText(defaults.objectType, 80)
        ? { objectType: cleanText(raw.objectType, 80) || cleanText(defaults.objectType, 80) }
        : {}),
      kind: raw.kind,
      stylePreset,
      dimensions,
      footprint,
      ...(raw.levels !== undefined && raw.levels !== null ? { levels: Number(raw.levels) } : {}),
      parts,
      materials,
      features: raw.features.map((feature: string) => feature.trim().slice(0, 200)),
      ...(collisionIntent && Object.keys(collisionIntent).length ? { collisionIntent } : {}),
    },
    error: null,
  };
}

function buildValidatedShape(input: unknown): { blueprint: ProceduralBlueprint | null; error: string | null } {
  return validateProceduralBlueprint(input);
}

/** Strict validation of the blueprint; returns null when valid. */
export function describeProceduralBlueprintProblem(input: unknown): string | null {
  if (!isRecord(input)) return '规划结果必须是 JSON 对象';
  if (typeof input.subject !== 'string' || !input.subject.trim() || input.subject.length > 160) return 'subject 缺失或过长';
  if (!PROCEDURAL_BLUEPRINT_KINDS.includes(input.kind)) return 'kind 必须是 building/object/character/mixed';
  if (input.objectType !== undefined && (typeof input.objectType !== 'string' || input.objectType.length > 80)) {
    return 'objectType 文本无效或过长';
  }
  const styleRaw = input.stylePreset ?? input.style;
  if (styleRaw !== undefined) {
    if (typeof styleRaw !== 'string' || !styleRaw.trim()) return 'stylePreset 必须是字符串';
    const normalized = normalizeProceduralStylePreset(styleRaw, '' as ProceduralStylePreset);
    if (!normalized || !(PROCEDURAL_STYLE_PRESETS as readonly string[]).includes(normalized)) {
      return 'stylePreset 必须是 realistic/stylized/lowpoly';
    }
  }
  const dimensions = input.dimensions;
  if (!isRecord(dimensions)) return '缺少 dimensions';
  for (const key of ['width', 'height', 'depth']) {
    if (!isFiniteMeter(dimensions[key], 0.1, 300)) return 'dimensions.' + key + ' 必须是 0.1–300 米之间的数值';
  }
  const footprint = input.footprint;
  if (!isRecord(footprint)) return '缺少 footprint';
  if (footprint.type === 'rect') {
    if (!isFiniteMeter(footprint.width, 0.1, 300) || !isFiniteMeter(footprint.depth, 0.1, 300)) {
      return 'footprint.width/depth 必须是 0.1–300 米之间的数值';
    }
  } else if (footprint.type === 'polygon') {
    const points = footprint.points;
    if (!Array.isArray(points) || points.length < 3 || points.length > 64) return 'footprint.points 需要 3–64 个顶点';
    if (!points.every((point: any) => isFiniteMeter(point?.x, -300, 300) && isFiniteMeter(point?.z, -300, 300))) {
      return 'footprint.points 坐标无效';
    }
    if (polygonArea(points.map((point: any) => ({ x: Number(point.x), z: Number(point.z) }))) < 0.05) {
      return 'footprint.points 面积过小或退化为一条线';
    }
  } else {
    return 'footprint.type 必须是 rect 或 polygon';
  }
  if (input.levels !== undefined && input.levels !== null && (!Number.isInteger(input.levels) || input.levels < 1 || input.levels > 120)) {
    return 'levels 必须是 1–120 的整数';
  }

  const materials = input.materials;
  if (!Array.isArray(materials) || materials.length < 1 || materials.length > PROCEDURAL_BLUEPRINT_MAX_MATERIALS) {
    return 'materials 需要 1–' + PROCEDURAL_BLUEPRINT_MAX_MATERIALS + ' 个材质';
  }
  const materialIds = new Set<string>();
  const materialNames = new Set<string>();
  for (const material of materials) {
    if (!isRecord(material)) return 'materials 项必须是对象';
    if (typeof material.name !== 'string' || !material.name.trim() || material.name.length > 80) return 'materials.name 缺失或过长';
    if (material.id !== undefined) {
      const id = typeof material.id === 'string' ? material.id.trim() : '';
      if (!BLUEPRINT_PART_ID_PATTERN.test(id)) return 'materials.id 必须是稳定 ID';
      if (materialIds.has(id)) return 'materials.id 不能重复：' + id;
      materialIds.add(id);
    }
    materialNames.add(material.name.trim().toLowerCase());
    if (material.color !== undefined) {
      if (typeof material.color !== 'string' || !BLUEPRINT_COLOR_PATTERN.test(material.color.trim())) {
        return 'materials.color 必须是 #rrggbb 颜色：' + material.name;
      }
    }
    for (const key of ['roughness', 'metalness'] as const) {
      if (material[key] === undefined) continue;
      if (typeof material[key] !== 'number' || !Number.isFinite(material[key]) || material[key] < 0 || material[key] > 1) {
        return 'materials.' + key + ' 必须在 0–1 之间：' + material.name;
      }
    }
    if (material.opacity !== undefined && (typeof material.opacity !== 'number' || !Number.isFinite(material.opacity) || material.opacity < 0.05 || material.opacity > 1)) {
      return 'materials.opacity 必须在 0.05–1 之间：' + material.name;
    }
    if (material.transparent !== undefined && typeof material.transparent !== 'boolean') {
      return 'materials.transparent 必须是布尔值：' + material.name;
    }
    if (material.emissive !== undefined && (typeof material.emissive !== 'string' || !BLUEPRINT_COLOR_PATTERN.test(material.emissive.trim()))) {
      return 'materials.emissive 必须是 #rrggbb 颜色：' + material.name;
    }
    if (material.emissiveIntensity !== undefined && (typeof material.emissiveIntensity !== 'number' || !Number.isFinite(material.emissiveIntensity) || material.emissiveIntensity < 0 || material.emissiveIntensity > 10)) {
      return 'materials.emissiveIntensity 必须在 0–10 之间：' + material.name;
    }
  }

  const parts = input.parts;
  if (!Array.isArray(parts) || parts.length < 3 || parts.length > PROCEDURAL_BLUEPRINT_MAX_PARTS) {
    return 'parts 需要 3–' + PROCEDURAL_BLUEPRINT_MAX_PARTS + ' 个部件';
  }
  const partIds = new Set<string>();
  const blueprintForBounds = {
    dimensions: {
      width: Number(dimensions.width),
      height: Number(dimensions.height),
      depth: Number(dimensions.depth),
    },
    footprint: footprint.type === 'polygon'
      ? { type: 'polygon' as const, points: footprint.points.map((point: any) => ({ x: Number(point.x), z: Number(point.z) })) }
      : { type: 'rect' as const, width: Number(footprint.width), depth: Number(footprint.depth) },
  };
  const extents = footprintExtents(blueprintForBounds);
  const spanX = Math.max(1, extents.maxX - extents.minX);
  const spanZ = Math.max(1, extents.maxZ - extents.minZ);
  const marginX = Math.max(2, spanX * 0.35);
  const marginZ = Math.max(2, spanZ * 0.35);
  const maxSize = Math.max(blueprintForBounds.dimensions.width, blueprintForBounds.dimensions.depth, blueprintForBounds.dimensions.height) * 2 + 10;
  const materialIdSet = new Set<string>();
  for (const material of materials) {
    const name = String(material.name).trim().toLowerCase();
    if (typeof material.id === 'string' && material.id.trim()) materialIdSet.add(material.id.trim().toLowerCase());
    const slug = slugifyId(name, '');
    if (slug) materialIdSet.add(slug);
    materialIdSet.add(name);
  }
  for (const part of parts) {
    if (!isRecord(part)) return 'parts 项必须是对象';
    const id = typeof part.id === 'string' ? part.id.trim() : '';
    if (!BLUEPRINT_PART_ID_PATTERN.test(id)) return 'parts.id 必须是字母/数字/下划线/连字符组成的稳定 ID';
    if (partIds.has(id)) return 'parts.id 不能重复：' + id;
    partIds.add(id);
    if (typeof part.role !== 'string' || !part.role.trim() || part.role.length > 120) return 'parts.role 缺失或过长';
    if (part.name !== undefined && (typeof part.name !== 'string' || !part.name.trim() || part.name.length > 120)) {
      return 'parts.name 无效或过长：' + id;
    }
    if (part.shape !== undefined && (typeof part.shape !== 'string' || part.shape.length > 40)) {
      return 'parts.shape 文本无效或过长：' + id;
    }
    if (part.position !== undefined && part.position !== null) {
      if (!isRecord(part.position)) return 'parts.position 必须是 {x,y,z}：' + id;
      for (const axis of ['x', 'y', 'z'] as const) {
        if (finiteNumber(part.position[axis]) === null) return 'parts.position.' + axis + ' 必须是数值：' + id;
      }
      const x = Number(part.position.x);
      const y = Number(part.position.y);
      const z = Number(part.position.z);
      if (x < extents.minX - marginX || x > extents.maxX + marginX || z < extents.minZ - marginZ || z > extents.maxZ + marginZ) {
        return 'parts.position 超出占地范围：' + id;
      }
      if (y < -2 || y > blueprintForBounds.dimensions.height * 1.5 + 10) {
        return 'parts.position 超出高度范围：' + id;
      }
    }
    const sizeInput = part.size ?? part.dimensions;
    if (sizeInput !== undefined && sizeInput !== null) {
      if (!isRecord(sizeInput)) return 'parts.size 必须是 {width,height,depth}：' + id;
      for (const key of ['width', 'height', 'depth'] as const) {
        const value = finiteNumber(sizeInput[key]);
        if (value === null || value < 0.05 || value > maxSize) {
          return 'parts.size.' + key + ' 超出合理范围：' + id;
        }
      }
    }
    if (part.material !== undefined && part.material !== null && part.material !== '') {
      const key = String(part.material).trim().toLowerCase();
      if (!materialIdSet.has(key)) return 'parts.material 引用了不存在的材质：' + id;
    }
    if (part.collision !== undefined && part.collision !== 'required' && part.collision !== 'none') {
      return 'parts.collision 必须是 required 或 none：' + id;
    }
  }

  const features = input.features;
  if (!Array.isArray(features) || features.length < 3 || features.length > PROCEDURAL_BLUEPRINT_MAX_FEATURES) {
    return 'features 需要 3–' + PROCEDURAL_BLUEPRINT_MAX_FEATURES + ' 条关键特征';
  }
  if (!features.every((feature: any) => typeof feature === 'string' && feature.trim() && feature.length <= 200)) {
    return 'features 文本无效或过长';
  }
  if (input.collisionIntent !== undefined && input.collisionIntent !== null) {
    if (!isRecord(input.collisionIntent)) return 'collisionIntent 必须是对象';
    if (input.collisionIntent.mode !== undefined && (typeof input.collisionIntent.mode !== 'string' || input.collisionIntent.mode.length > 80)) {
      return 'collisionIntent.mode 文本无效或过长';
    }
    if (input.collisionIntent.notes !== undefined && (typeof input.collisionIntent.notes !== 'string' || input.collisionIntent.notes.length > 400)) {
      return 'collisionIntent.notes 文本无效或过长';
    }
  }
  return null;
}

export function normalizeProceduralBlueprint(input: unknown, defaults: { stylePreset?: ProceduralStylePreset; objectType?: string } = {}): ProceduralBlueprint | null {
  return buildValidatedShape(input).blueprint || null;
}

/** Human-readable plan summary for progress events and chat cards. */
export function summarizeProceduralBlueprint(input: unknown): string {
  const blueprint = normalizeProceduralBlueprint(input);
  if (!blueprint) {
    const problem = describeProceduralBlueprintProblem(input);
    return problem ? '蓝图无效：' + problem : '蓝图无效';
  }
  const parts = blueprint.parts.slice(0, 10).map(part => part.id + '(' + part.name + ')').join('、');
  const moreParts = blueprint.parts.length > 10 ? ' 等 ' + blueprint.parts.length + ' 个部件' : '';
  const materials = blueprint.materials
    .slice(0, 6)
    .map(material => material.name + (material.color ? material.color : ''))
    .join('、');
  const materialMore = blueprint.materials.length > 6 ? ' 等 ' + blueprint.materials.length + ' 种材质' : '';
  const footprint = blueprint.footprint.type === 'polygon'
    ? '多边形 ' + blueprint.footprint.points.length + ' 顶点'
    : blueprint.footprint.width + '×' + blueprint.footprint.depth + ' m';
  return [
    '蓝图：' + blueprint.subject + '（' + blueprint.kind + ' / ' + blueprint.stylePreset + '）',
    '尺寸 ' + blueprint.dimensions.width + '×' + blueprint.dimensions.height + '×' + blueprint.dimensions.depth + ' m',
    '占地 ' + footprint,
    blueprint.levels ? '层数 ' + blueprint.levels : '',
    '部件：' + parts + moreParts,
    '材质：' + materials + materialMore,
    '特征：' + blueprint.features.slice(0, 6).join('、') + (blueprint.features.length > 6 ? ' 等' : ''),
  ].filter(Boolean).join('；');
}

/** Machine-checkable blueprint JSON injected into generation/repair prompts. */
export function buildBlueprintPromptConstraint(input: unknown, maxLength = 16000): string {
  const blueprint = normalizeProceduralBlueprint(input);
  const payload = blueprint || input;
  const serialized = JSON.stringify(payload);
  return serialized.length <= maxLength ? serialized : serialized.slice(0, maxLength);
}

/** Blueprint checklist text for the visual quality reviewer. */
export function buildBlueprintReviewChecklist(input: unknown): string {
  const blueprint = normalizeProceduralBlueprint(input);
  if (!blueprint) return '';
  const lines = [
    'Validated blueprint (must be checked against the rendered screenshots):',
    '- Subject: ' + blueprint.subject + ' / kind: ' + blueprint.kind + ' / style: ' + blueprint.stylePreset,
    '- Planned dimensions (m): ' + blueprint.dimensions.width + ' x ' + blueprint.dimensions.height + ' x ' + blueprint.dimensions.depth,
    '- Planned parts that must exist and be visible: ' + blueprint.parts.map(part => part.id + '=' + (part.name || part.role)).join(', '),
    '- Planned materials/colors: ' + blueprint.materials
      .map(material => material.name + (material.color ? ' ' + material.color : '') + (material.roughness !== undefined ? ' roughness ' + material.roughness : ''))
      .join('; '),
    '- Required features: ' + blueprint.features.join('; '),
    'Report missing planned parts, wrong material/color/scale or missing features as issues with the matching componentId and a concrete minimal repairInstruction.',
  ];
  return lines.join('\n');
}

/**
 * Compare the executed model against the blueprint: planned parts present and
 * visible, overall proportions plausible. Returns human-readable problems.
 */
export function describeBlueprintCoverageProblems(
  input: unknown,
  actual: { partIds?: string[]; visiblePartIds?: string[]; bounds?: { width: number; height: number; depth: number } } = {},
): string[] {
  const blueprint = normalizeProceduralBlueprint(input);
  if (!blueprint) return [];
  const problems: string[] = [];
  const actualIds = new Set((actual.partIds || []).map(id => String(id).trim().toLowerCase()));
  const visibleIds = new Set((actual.visiblePartIds || []).map(id => String(id).trim().toLowerCase()));
  const hasVisibility = Array.isArray(actual.visiblePartIds);
  if (actualIds.size) {
    for (const part of blueprint.parts) {
      const key = part.id.toLowerCase();
      if (!actualIds.has(key)) {
        problems.push('蓝图中的部件缺失：' + part.id + '（' + (part.name || part.role) + '）');
      } else if (hasVisibility && !visibleIds.has(key)) {
        problems.push('蓝图中的部件不可见：' + part.id);
      }
    }
  }
  const bounds = actual.bounds;
  if (bounds && [bounds.width, bounds.height, bounds.depth].every(value => Number.isFinite(value) && value > 0)) {
    const pairs: Array<[string, number, number]> = [
      ['宽度', bounds.width, blueprint.dimensions.width],
      ['高度', bounds.height, blueprint.dimensions.height],
      ['进深', bounds.depth, blueprint.dimensions.depth],
    ];
    for (const [label, actualValue, planned] of pairs) {
      const ratio = actualValue / planned;
      if (ratio < 0.3 || ratio > 3.5) {
        problems.push('整体' + label + '与蓝图偏差过大：实际 ' + actualValue.toFixed(2) + ' m，计划 ' + planned + ' m');
      }
    }
  }
  return problems;
}
