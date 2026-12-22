import {
  buildBlueprintPromptConstraint,
  buildBlueprintReviewChecklist,
  describeBlueprintCoverageProblems,
  describeProceduralBlueprintProblem,
  normalizeProceduralBlueprint,
  summarizeProceduralBlueprint,
} from './procedural-model-blueprint';

function validBlueprint(overrides: Record<string, any> = {}) {
  return {
    version: 1,
    subject: '两层教学楼',
    kind: 'building',
    stylePreset: 'realistic',
    dimensions: { width: 20, height: 8, depth: 12 },
    footprint: { type: 'rect', width: 20, depth: 12 },
    levels: 2,
    parts: [
      { id: 'body', name: '主体', role: 'main walls', shape: 'box', position: { x: 0, y: 4, z: 0 }, size: { width: 20, height: 8, depth: 12 }, material: 'wall', collision: 'required' },
      { id: 'roof', name: '屋顶', role: 'parapet roof', shape: 'box', position: { x: 0, y: 8.4, z: 0 }, size: { width: 20, height: 0.8, depth: 12 }, material: 'wall', collision: 'required' },
      { id: 'windows-front', name: '正面窗带', role: 'window bands', shape: 'grid', position: { x: 0, y: 1.2, z: 6.05 }, size: { width: 16, height: 4, depth: 0.2 }, material: 'glass', collision: 'none' },
    ],
    materials: [
      { id: 'wall', name: '米色墙面', color: '#e6ddd0', roughness: 0.85, metalness: 0 },
      { id: 'glass', name: '蓝灰玻璃', color: '#7ca9c9', roughness: 0.15, metalness: 0.1, opacity: 0.55, transparent: true },
    ],
    features: ['两层体量', '正面横向窗带', '女儿墙屋顶'],
    ...overrides,
  };
}

describe('procedural model blueprint validation', () => {
  it('accepts and normalizes a rich blueprint', () => {
    expect(describeProceduralBlueprintProblem(validBlueprint())).toBeNull();
    const blueprint = normalizeProceduralBlueprint(validBlueprint());
    expect(blueprint).toMatchObject({
      version: 1,
      subject: '两层教学楼',
      kind: 'building',
      stylePreset: 'realistic',
      dimensions: { width: 20, height: 8, depth: 12 },
      levels: 2,
    });
    expect(blueprint!.parts[0]).toMatchObject({ id: 'body', name: '主体', material: 'wall', collision: 'required' });
    expect(blueprint!.materials[1]).toMatchObject({ id: 'glass', opacity: 0.55, transparent: true });
  });

  it('stays backward compatible with legacy draft-spec shapes', () => {
    const legacy = {
      subject: '两层小教学楼',
      kind: 'building',
      dimensions: { width: 20, height: 8, depth: 12 },
      footprint: { type: 'rect', width: 20, depth: 12 },
      parts: [
        { id: 'body', role: 'main mass' },
        { id: 'roof', role: 'flat roof' },
        { id: 'windows', role: 'window bands' },
      ],
      materials: [{ name: 'wall', color: '#e8e4da' }],
      features: ['平屋顶', '横向窗带', '入口台阶'],
    };
    expect(describeProceduralBlueprintProblem(legacy)).toBeNull();
    const normalized = normalizeProceduralBlueprint(legacy, { stylePreset: 'stylized' })!;
    expect(normalized.stylePreset).toBe('stylized');
    expect(normalized.parts[0]).toMatchObject({ id: 'body', name: 'main mass', role: 'main mass' });
    expect(normalized.materials[0]).toMatchObject({ id: 'wall', name: 'wall', color: '#e8e4da' });
  });

  it('rejects invalid dimensions, duplicate ids, out-of-bounds coordinates and bad material references', () => {
    expect(describeProceduralBlueprintProblem(validBlueprint({ dimensions: { width: 0, height: 8, depth: 12 } })))
      .toContain('dimensions.width');
    expect(describeProceduralBlueprintProblem(validBlueprint({ dimensions: { width: 20, height: 800, depth: 12 } })))
      .toContain('dimensions.height');
    const duplicateParts = validBlueprint();
    duplicateParts.parts[1].id = 'body';
    expect(describeProceduralBlueprintProblem(duplicateParts)).toContain('不能重复');
    const outOfBounds = validBlueprint();
    outOfBounds.parts[0].position = { x: 100, y: 4, z: 0 };
    expect(describeProceduralBlueprintProblem(outOfBounds)).toContain('超出占地范围');
    const badMaterial = validBlueprint();
    badMaterial.parts[0].material = 'missing-material';
    expect(describeProceduralBlueprintProblem(badMaterial)).toContain('不存在的材质');
    expect(describeProceduralBlueprintProblem(validBlueprint({ stylePreset: 'neon-dream' }))).toContain('stylePreset');
    const duplicateMaterial: any = validBlueprint();
    duplicateMaterial.materials.push({ id: 'wall', name: '重复材质' });
    expect(describeProceduralBlueprintProblem(duplicateMaterial)).toContain('materials.id 不能重复');
    expect(describeProceduralBlueprintProblem(validBlueprint({ parts: validBlueprint().parts.slice(0, 2) })))
      .toContain('parts 需要');
    expect(describeProceduralBlueprintProblem(validBlueprint({ footprint: { type: 'polygon', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 2, z: 0 }] } })))
      .toContain('面积过小');
  });

  it('builds summaries, prompt constraints and review checklists', () => {
    const summary = summarizeProceduralBlueprint(validBlueprint());
    expect(summary).toContain('两层教学楼');
    expect(summary).toContain('20×8×12 m');
    expect(summary).toContain('body(主体)');
    expect(summary).toContain('米色墙面#e6ddd0');
    expect(buildBlueprintPromptConstraint(validBlueprint())).toContain('"subject":"两层教学楼"');
    const checklist = buildBlueprintReviewChecklist(validBlueprint());
    expect(checklist).toContain('Planned parts that must exist and be visible');
    expect(checklist).toContain('windows-front');
    expect(checklist).toContain('#e6ddd0');
  });

  it('checks executed model coverage for missing/invisible parts and size drift', () => {
    expect(describeBlueprintCoverageProblems(validBlueprint(), {
      partIds: ['body', 'roof', 'windows-front'],
      visiblePartIds: ['body', 'roof', 'windows-front'],
      bounds: { width: 20, height: 8.8, depth: 12 },
    })).toEqual([]);
    const problems = describeBlueprintCoverageProblems(validBlueprint(), {
      partIds: ['body', 'roof'],
      visiblePartIds: ['body'],
      bounds: { width: 80, height: 2, depth: 12 },
    });
    expect(problems.some(item => item.includes('缺失：windows-front'))).toBe(true);
    expect(problems.some(item => item.includes('不可见：roof'))).toBe(true);
    expect(problems.some(item => item.includes('偏差过大'))).toBe(true);
  });
});
