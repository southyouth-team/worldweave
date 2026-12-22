import {
  GLB_AI_EDIT_MAX_OPERATIONS,
  normalizeGlbAiEditOperation,
  normalizeGlbAiEditOperations,
  normalizeGlbAiEditResult,
} from './glb-edit-operations';

describe('GLB AI 编辑结构化操作校验', () => {
  it('规范化合法的材质/显隐/变换/删除/复制/新增/碰撞操作并钳制数值', () => {
    expect(normalizeGlbAiEditOperation({
      op: 'setMaterial', partId: 'Body', color: '#FF8800', roughness: 2, metalness: -1, opacity: 0.4,
    })).toEqual({
      op: 'setMaterial', partId: 'Body', color: '#ff8800', roughness: 1, metalness: 0, opacity: 0.4,
    });
    expect(normalizeGlbAiEditOperation({ op: 'hidePart', partId: 'Body' }))
      .toEqual({ op: 'setVisibility', partId: 'Body', visible: false });
    expect(normalizeGlbAiEditOperation({ op: 'setVisible', partId: 'Body', visible: true }))
      .toEqual({ op: 'setVisibility', partId: 'Body', visible: true });
    expect(normalizeGlbAiEditOperation({ op: 'setTransform', partId: 'Body', position: [1, 2, 3], rotation: [0, 1.57, 0] }))
      .toEqual({ op: 'setTransform', partId: 'Body', position: [1, 2, 3], rotation: [0, 1.57, 0] });
    expect(normalizeGlbAiEditOperation({ op: 'removePart', partId: 'Roof' }))
      .toEqual({ op: 'deletePart', partId: 'Roof' });
    expect(normalizeGlbAiEditOperation({ op: 'copyPart', partId: 'Body', offset: [2, 0, 0], newPartId: 'copy-a' }))
      .toMatchObject({ op: 'duplicatePart', partId: 'Body', newPartId: 'copy-a', offset: [2, 0, 0] });
    expect(normalizeGlbAiEditOperation({ op: 'addPart', name: '雨棚', shape: 'box', size: [4, 0, 2], color: '#ff0000' }))
      .toMatchObject({
        op: 'addPrimitive', name: '雨棚', shape: 'box',
        dimensions: { width: 4, height: 0.02, depth: 2 }, position: [0, 0.01, 0], color: '#ff0000',
      });
    expect(normalizeGlbAiEditOperation({ op: 'setBlocksMovement', partId: 'Body', blocksMovement: true }))
      .toEqual({ op: 'setCollider', partId: 'Body', blocksMovement: true });
    expect(normalizeGlbAiEditOperation({ op: 'setCollider', target: 'bounds', blocksMovement: false }))
      .toEqual({ op: 'setCollider', target: 'bounds', blocksMovement: false });
  });

  it('拒绝代码/未知操作、缺失字段与非法类型，避免把任意 payload 透传给前端', () => {
    expect(normalizeGlbAiEditOperation(null)).toBeNull();
    expect(normalizeGlbAiEditOperation('setMaterial')).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'eval', code: 'fetch("/x")' })).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'setMaterial', partId: 'Body' })).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'setMaterial', partId: 'Body', color: 'javascript:alert(1)' })).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'setTransform', partId: 'Body' })).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'setTransform', partId: 'Body', position: ['a', 0, 0] })).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'setVisibility', partId: 'Body' })).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'duplicatePart' })).toBeNull();
    expect(normalizeGlbAiEditOperation({ op: 'addPrimitive', shape: 'torus' })).toMatchObject({ shape: 'box' });
    expect(normalizeGlbAiEditOperation({ op: 'setCollider', partId: 'Body' })).toBeNull();
  });

  it('最多保留 40 条有效操作并清理非对象项', () => {
    const many = Array.from({ length: 80 }, (_, index) => ({ op: 'hidePart', partId: `p${index}` }));
    const operations = normalizeGlbAiEditOperations([null, ...many, { op: 'eval' }]);
    expect(operations).toHaveLength(GLB_AI_EDIT_MAX_OPERATIONS);
    expect(operations[0]).toEqual({ op: 'setVisibility', partId: 'p0', visible: false });
  });

  it('归一化 AI 结果只返回 reply/changeSummary/operations，不带任何密钥或上游字段', () => {
    const result = normalizeGlbAiEditResult({
      reply: ' 已修改 ',
      changeSummary: '屋顶改红',
      operations: [
        { op: 'setMaterial', materialId: 'Red', color: '#FF0000' },
        { op: 'script', source: 'process.env.KEY' },
      ],
      apiKey: 'sk-secret',
      baseUrl: 'http://internal',
      model: 'secret-model',
    });
    expect(result).toEqual({
      reply: '已修改',
      changeSummary: '屋顶改红',
      operations: [{ op: 'setMaterial', materialId: 'Red', color: '#ff0000' }],
    });
    expect(JSON.stringify(result)).not.toContain('sk-secret');
    expect(normalizeGlbAiEditResult({ reply: '', operations: [] })).toMatchObject({
      reply: 'AI 已处理该指令', operations: [],
    });
  });
});
