/**
 * Shared, pure prompt-assembly helpers for procedural Three.js model generation.
 * Used by the backend prompts and frontend tests; no runtime dependency on AI services.
 */

export type ProceduralStylePreset = 'realistic' | 'stylized' | 'lowpoly';

export const PROCEDURAL_STYLE_PRESETS: readonly ProceduralStylePreset[] = ['realistic', 'stylized', 'lowpoly'];

/** Map free-form visualStyle input (English or Chinese) onto the supported preset set. */
export function normalizeProceduralStylePreset(value: unknown, fallback: ProceduralStylePreset = 'stylized'): ProceduralStylePreset {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!text) return fallback;
  if (/realis|摄影|写实|真实|逼真|photo/.test(text)) return 'realistic';
  if (/low[\s_-]*poly|低多边形|低模|lowpoly|flat/.test(text)) return 'lowpoly';
  if (/stylized|风格|卡通|stylised|cartoon/.test(text)) return 'stylized';
  return fallback;
}

export function describeProceduralStylePreset(preset: ProceduralStylePreset): string {
  if (preset === 'realistic') {
    return [
      'Style preset: realistic.',
      'Emphasize believable real-world proportions and layered architecture: base/ground contact, plinth, wall depth, window openings with frames and mullions, doors with frames, cornices/eaves, columns, railings, balconies, roof overhang and parapets where appropriate.',
      'Use PBR material parameters deliberately: hex color, roughness (glass/metal low, masonry mid-high), metalness (metal 0.6-1, non-metal 0), opacity/transparent only for real glass or water.',
      'Prefer more meaningful sub-parts (8-48 parts) with stable componentIds and practical real-time mesh counts; avoid box-only massing unless the object is genuinely simple.',
      'Do not use canvas textures, external images or DOM APIs; express detail with real geometry and materials.',
    ].join(' ');
  }
  if (preset === 'lowpoly') {
    return [
      'Style preset: low-poly.',
      'Keep the silhouette readable with clean flat-shaded primitives, low segment counts, minimal trim and fewer parts (3-20).',
      'Use simple color blocks with roughness around 0.7-0.95 and low metalness; skip tiny decorative details.',
    ].join(' ');
  }
  return [
    'Style preset: stylized.',
    'Use clean simplified volumes with clear color blocks and a moderate level of detail; readable silhouette first, then main windows/doors/roof features.',
    'Use PBR material parameters with moderate roughness and restrained metalness; keep the model practical for real-time rendering.',
  ].join(' ');
}

/**
 * Runtime kit injected as the third factory argument by the worker:
 * export function createModel(THREE, params = {}, kit = {}).
 * Source stays self-contained (no imports); the worker owns the helper implementation.
 */
export const PROCEDURAL_KIT_CONTRACT = [
  'Reusable geometry kit (available as the third factory argument: export function createModel(THREE, params = {}, kit = {}) { ... }).',
  'The kit is created by the host from THREE and returns THREE.Group helpers made of real meshes and MeshStandardMaterial. Using kit helpers is strongly preferred over hand-writing repetitive geometry because it stabilizes proportions and detail quality.',
  'All kit helpers return a THREE.Group centered on X/Z with the bottom at local y=0 unless noted, and all are deterministic. Set userData.componentId and userData.collisionPolicy on the part groups you create (helper outputs have no componentId).',
  'Available helpers:',
  '- kit.window({ width=1.2, height=1.6, frameColor="#e8e4da", glassColor="#7ca9c9", frameThickness=0.08, mullions=true, glassOpacity=0.55 }) -> Group, plane faces +Z, bottom-center origin.',
  '- kit.windowGrid({ columns=3, rows=2, cellWidth=1.4, cellHeight=1.7, gapX=0.4, gapY=0.5, frameColor, glassColor, frameThickness=0.08, mullions=true, sill=false }) -> Group, grid of windows facing +Z, bottom-center origin; overall width = columns*cellWidth + (columns-1)*gapX.',
  '- kit.door({ width=1.2, height=2.2, color="#7a5c3e", frameColor="#d8d2c4", glass=false, glassColor="#9cc7e0", double=false }) -> Group, faces +Z, bottom-center origin.',
  '- kit.canopy({ width=3, depth=1.4, thickness=0.18, color="#d8d2c4", columns=false, columnHeight=2.6, columnRadius=0.12 }) -> Group. Without columns the slab bottom is at y=0; with columns=true the group rests on the ground (columns from y=0 to columnHeight, slab on top).',
  '- kit.steps({ width=3, depth=1.5, height=0.6, steps=4, color="#bdb7a8" }) -> Group, bottom-center origin, steps rise toward +Z.',
  '- kit.column({ radius=0.25, height=3.2, color="#e6e1d5", segments=16, capital=true, base=true }) -> Group, bottom-center origin.',
  '- kit.railing({ length=3, height=1.05, posts=4, postRadius=0.04, color="#4a4a4a", horizontalRails=2 }) -> Group, runs along X, bottom-center origin.',
  '- kit.balcony({ width=3, depth=1.2, slabThickness=0.14, railingHeight=1.05, color="#d8d2c4", railingColor="#4a4a4a" }) -> Group, slab bottom at y=0, extends toward +Z from z=0, front railing included.',
  '- kit.pitchedRoof({ width=8, depth=6, height=2.2, overhang=0.5, color="#7d4b3a", thickness=0.2, roughness=0.8 }) -> Group, gable ridge along Z, triangular solid prism with eaves overhang, base bottom at y=0 centered on X/Z.',
  '- kit.cornice({ width=8, depth=6, height=0.25, overhang=0.25, color="#e8e4da" }) -> Group, projecting perimeter band/slab, bottom-center origin at the top of walls.',
  '- kit.parapet({ width=8, depth=6, height=0.8, thickness=0.25, color="#e8e4da" }) -> Group, four roof-edge walls around a width x depth perimeter, bottom-center origin.',
  '- kit.tree({ height=5, trunkHeight=2.2, trunkRadius=0.18, crownRadius=1.5, layers=3, trunkColor="#6b4a2f", leafColor="#3f7d3a" }) -> Group, trunk plus multi-layer crown, bottom-center origin.',
  '- kit.streetLight({ height=4.5, armLength=1.1, poleColor="#3b4045", lampColor="#fff2cc", lampEmissive=true }) -> Group, pole with arm toward +X and lamp head, bottom-center origin; emissive mesh only, no THREE.Light.',
  '- kit.bench({ width=1.8, depth=0.55, seatHeight=0.45, color="#9b6b43", legColor="#3d3d3d", backrest=true }) -> Group, faces +Z, bottom-center origin.',
  '- kit.roadMarking({ length=3, width=0.15, color="#f2f2f2", thickness=0.02, dashed=false, dashLength=1, gap=1 }) -> Group, runs along X, laid on y=0.',
  'Example usage: const frontWindows = kit.windowGrid({ columns: 4, rows: 2, cellWidth: 1.5, cellHeight: 1.6 }); frontWindows.userData.componentId = "windows-front"; frontWindows.userData.collisionPolicy = "none"; body.add(frontWindows); frontWindows.position.set(0, 1.0, depth / 2 + 0.02);',
].join('\n');

const FEW_SHOT_EXAMPLES: Record<string, string> = {
  building: [
    'Few-shot reference (building skeleton; adapt dimensions, part ids and materials to the request, never copy blindly):',
    'const body = new THREE.Group(); body.userData.componentId = "body"; body.userData.collisionPolicy = "required";',
    'const wallMat = new THREE.MeshStandardMaterial({ color: "#e6ddd0", roughness: 0.85, metalness: 0 });',
    'const shell = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat); shell.position.y = h / 2; body.add(shell);',
    'const frontWindows = kit.windowGrid({ columns: 5, rows: levels, cellWidth: 1.5, cellHeight: 1.5, gapX: 0.45, gapY: 0.6, sill: true }); frontWindows.userData.componentId = "windows-front"; frontWindows.userData.collisionPolicy = "none"; frontWindows.position.set(0, 1.1, d / 2 + 0.01); body.add(frontWindows);',
    'const entrance = kit.door({ width: 1.6, height: 2.4, double: true, glass: true }); entrance.userData.componentId = "door-main"; entrance.userData.collisionPolicy = "none"; entrance.position.set(0, 0, d / 2 + 0.02); body.add(entrance);',
    'const steps = kit.steps({ width: 3.4, depth: 1.6, height: 0.45, steps: 3 }); steps.userData.componentId = "entrance-steps"; steps.userData.collisionPolicy = "none"; steps.position.set(0, 0, d / 2 + 0.02); body.add(steps);',
    'const roof = kit.parapet({ width: w, depth: d, height: 0.9, thickness: 0.28 }); roof.userData.componentId = "parapet"; roof.userData.collisionPolicy = "required"; roof.position.y = h; body.add(roof);',
    'Keep each planned part as its own Group with a stable componentId and collisionPolicy; split wall colliders around doorways.',
  ].join('\n'),
  tree: [
    'Few-shot reference (tree skeleton):',
    'const tree = kit.tree({ height: 6, trunkHeight: 2.4, trunkRadius: 0.2, crownRadius: 1.8, layers: 3 });',
    'tree.userData.componentId = "tree"; tree.userData.collisionPolicy = "none";',
    'Add a separate trunk collider part if the tree should block movement; keep foliage collisionPolicy="none".',
  ].join('\n'),
  streetlight: [
    'Few-shot reference (street light skeleton):',
    'const lamp = kit.streetLight({ height: 5, armLength: 1.2, lampEmissive: true });',
    'lamp.userData.componentId = "street-light"; lamp.userData.collisionPolicy = "required";',
    'If the request needs controllable lighting, add a PointLight parented under a componentId group and declare environmentBindings (lighting.artificial.enabled) with userData.stateBinding.',
  ].join('\n'),
  bench: [
    'Few-shot reference (bench skeleton):',
    'const bench = kit.bench({ width: 1.9, depth: 0.6, seatHeight: 0.45, backrest: true });',
    'bench.userData.componentId = "bench"; bench.userData.collisionPolicy = "required";',
    'Declare a box collider in modelCapabilityManifest matching the seat/bounds.',
  ].join('\n'),
  generic: [
    'Few-shot reference (generic object skeleton):',
    'Build one root Group; create meaningful child Groups with stable componentIds and collisionPolicy; use kit helpers when they fit and BufferGeometry/Lathe/Extrude for unique silhouettes; assign PBR materials with deliberate color/roughness/metalness.',
  ].join('\n'),
};

/** Choose compact few-shot prompt snippets matched to the object type/prompt text. */
export function selectProceduralFewShotPrompt(input: { prompt?: string; objectType?: string; stylePreset?: ProceduralStylePreset } = {}): string {
  const text = `${input.objectType || ''} ${input.prompt || ''}`.toLowerCase();
  const picked: string[] = [];
  if (/楼|房|馆|宿|办公|教学楼|图书馆|校门|门楼|亭|建筑|building|house|school|museum|library|pavilion|gate/.test(text)) picked.push(FEW_SHOT_EXAMPLES.building);
  if (/树|tree|松|银杏|梧桐|palm/.test(text)) picked.push(FEW_SHOT_EXAMPLES.tree);
  if (/路灯|街灯|灯柱|street\s*light|lamp\s*post|streetlight/.test(text)) picked.push(FEW_SHOT_EXAMPLES.streetlight);
  if (/长椅|椅|凳|bench|seat/.test(text)) picked.push(FEW_SHOT_EXAMPLES.bench);
  if (!picked.length) picked.push(FEW_SHOT_EXAMPLES.generic);
  return picked.slice(0, 2).join('\n\n');
}
