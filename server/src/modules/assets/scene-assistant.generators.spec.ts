import { describeProceduralMetadataProblems, describeProceduralSourceProblems } from '../../shared/procedural-model-validation';
import {
  buildParametricProceduralAsset,
  listParametricGenerators,
  sanitizeParametricGeneratorParams,
} from './scene-assistant.generators';

describe('全局 AI 内置参数化模型生成器', () => {
  it('列出可扩展生成器并截断参数到安全范围', () => {
    expect(listParametricGenerators().map((item) => item.name)).toEqual(expect.arrayContaining(['wall', 'block']));
    const wall = sanitizeParametricGeneratorParams('wall', {
      length: 999,
      height: -5,
      thickness: '0.4',
      color: 'not-a-color',
      pillars: false,
      doorwayWidth: 999,
      doorwayHeight: 999,
      unknownField: 'ignored',
    });
    expect(wall.length).toBe(60);
    expect(wall.height).toBe(0.3);
    expect(wall.thickness).toBe(0.4);
    expect(wall.color).toBe('#c9bfa8');
    expect(wall.pillars).toBe(false);
    expect(wall.doorwayWidth).toBe(48);
    expect(wall.unknownField).toBeUndefined();
    expect(() => sanitizeParametricGeneratorParams('spaceship', {})).toThrow(/未知的参数化生成器/);
  });

  it('墙段源码通过静态校验、带碰撞声明/参数/部件 ID，并支持门洞分段碰撞', () => {
    const built = buildParametricProceduralAsset({
      generator: 'wall',
      name: '校园围墙墙段',
      params: { length: 8, height: 2.6, thickness: 0.36, color: '#c9bfa8', pillars: true },
    });
    expect(built.sourceCode).toContain('export function createModel(THREE, params = {})');
    expect(built.sourceCode).toContain("componentId: 'wall-body'");
    expect(built.sourceCode).toContain("collisionPolicy: 'required'");
    expect(built.sourceCode).toContain("collisionPolicy: 'none'");
    expect(built.sourceCode).toContain('wall-collider');
    expect(describeProceduralSourceProblems(built.sourceCode)).toEqual([]);
    expect(describeProceduralMetadataProblems({ parameters: built.parameters })).toEqual([]);
    expect(built.parameters.find((item) => item.id === 'length')?.default).toBe(8);
    expect(built.dimensions).toEqual({ width: 8, height: 2.6, depth: 0.36 });
    expect(built.metadata).toMatchObject({
      name: '校园围墙墙段',
      category: 'wall',
      assetKind: 'procedural',
      generator: 'wall',
      dimensions: { width: 8, height: 2.6, depth: 0.36 },
    });
    expect(built.metadata.uploadedBy).toBeUndefined();
    expect(JSON.stringify(built.metadata)).not.toMatch(/userId|apiKey|token/i);

    const doorway = buildParametricProceduralAsset({
      generator: 'wall',
      name: '校门门洞墙',
      params: { length: 12, height: 3, thickness: 0.4, doorwayWidth: 4, doorwayHeight: 2.4 },
    });
    expect(describeProceduralSourceProblems(doorway.sourceCode)).toEqual([]);
    expect(doorway.sourceCode).toContain('wall-collider-left');
    expect(doorway.sourceCode).toContain('wall-collider-right');
    expect(doorway.sourceCode).toContain('wall-collider-lintel');
    expect(doorway.parameters.find((item) => item.id === 'doorwayWidth')?.default).toBe(4);
  });

  it('基础体块生成器也通过静态校验且尺寸受控', () => {
    const built = buildParametricProceduralAsset({
      generator: 'block',
      name: '门柱',
      params: { width: 0.8, height: 3.2, depth: 0.8, color: '#9d917c' },
    });
    expect(describeProceduralSourceProblems(built.sourceCode)).toEqual([]);
    expect(describeProceduralMetadataProblems({ parameters: built.parameters })).toEqual([]);
    expect(built.dimensions).toEqual({ width: 0.8, height: 3.2, depth: 0.8 });
    expect(built.sourceCode).toContain('block-collider');
  });

  it('生成源码可在受控工厂环境中实际构建 THREE 对象（含门洞分段碰撞与部件元数据）', () => {
    const createFakeThree = () => {
      class Vector3 {
        x: number
        y: number
        z: number
        constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z }
        set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this }
      }
      class Object3D {
        children: any[]
        userData: any
        name: string
        position: any
        visible: boolean
        constructor() {
          this.children = []
          this.userData = {}
          this.name = ''
          this.position = new Vector3()
          this.visible = true
        }
        add(...items: any[]) { this.children.push(...items); return this }
        traverse(visitor: any) { visitor(this); for (const child of this.children) child.traverse?.(visitor) }
      }
      class Group extends Object3D {}
      class Mesh extends Object3D {
        geometry: any
        material: any
        constructor(geometry: any, material: any) {
          super()
          this.geometry = geometry
          this.material = material
        }
      }
      class BoxGeometry {
        parameters: any
        constructor(width: any, height: any, depth: any) { this.parameters = { width, height, depth } }
      }
      class MeshStandardMaterial {
        constructor(options: any) { Object.assign(this, options) }
      }
      return { Group, Mesh, BoxGeometry, MeshStandardMaterial }
    }
    const evaluate = (sourceCode: string) => {
      const stripped = sourceCode.replace(/^\s*export\s+/gm, '');
      // eslint-disable-next-line no-new-func
      const factory = new Function(`${stripped}
return { createModel, modelCapabilityManifest, modelParameters, modelParts };`);
      return factory() as any;
    }
    const fakeThree = createFakeThree();
    const wall = evaluate(buildParametricProceduralAsset({ generator: 'wall', name: '墙', params: { length: 8, height: 2.5, thickness: 0.36 } }).sourceCode);
    const root = wall.createModel(fakeThree, {});
    expect(root.isGroup).toBeUndefined();
    expect(root.children.length).toBeGreaterThanOrEqual(2);
    expect(root.userData.wallDimensions).toMatchObject({ length: 8, height: 2.5, thickness: 0.36 });
    expect(root.userData.wallParts).toEqual({ body: 'wall-body', trim: 'wall-trim', pillars: 'wall-pillars' });
    expect(wall.modelCapabilityManifest.capabilities.spatial.colliders).toHaveLength(1);
    expect(wall.modelCapabilityManifest.capabilities.spatial.colliders[0]).toMatchObject({
      id: 'wall-collider',
      targetPartId: 'wall-body',
      shape: 'box',
      blocksMovement: true,
      size: { x: 8, y: 2.5, z: 0.36 },
    });
    const bodyPart = root.children.find((child: any) => child.userData.componentId === 'wall-body');
    expect(bodyPart).toBeTruthy();
    expect(bodyPart.userData.collisionPolicy).toBe('required');
    expect(bodyPart.children[0].geometry.parameters).toEqual({ width: 8, height: 2.5, depth: 0.36 });
    const trimPart = root.children.find((child: any) => child.userData.componentId === 'wall-trim');
    expect(trimPart.userData.collisionPolicy).toBe('none');

    const doorwaySource = buildParametricProceduralAsset({
      generator: 'wall',
      params: { length: 12, height: 3, thickness: 0.4, doorwayWidth: 4, doorwayHeight: 2.4 },
    }).sourceCode;
    const doorway = evaluate(doorwaySource);
    const doorwayRoot = doorway.createModel(fakeThree, {});
    const colliders = doorway.modelCapabilityManifest.capabilities.spatial.colliders;
    expect(colliders.map((item: any) => item.id)).toEqual(['wall-collider-left', 'wall-collider-right', 'wall-collider-lintel']);
    expect(colliders[0].center.x).toBeLessThan(0);
    expect(colliders[1].center.x).toBeGreaterThan(0);
    expect(colliders[2].center.y).toBeGreaterThan(2.4);
    const doorwayBody = doorwayRoot.children.find((child: any) => child.userData.componentId === 'wall-body');
    expect(doorwayBody.children).toHaveLength(3);
    // 门洞净空中心不应被碰撞体覆盖
    expect(colliders.every((item: any) => Math.abs(item.center.x) > 1.9 || item.center.y > 2.4)).toBe(true);
  });
})
