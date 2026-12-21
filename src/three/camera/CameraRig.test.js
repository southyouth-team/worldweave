import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CameraRig } from './CameraRig.js'

// rotateFirst/rotateThird 是纯姿态数值方法，不依赖 DOM；
// 用原型对象绕过需要 domElement/OrbitControls 的构造函数，只装配它们读取的字段。
function createBareRig() {
  const rig = Object.create(CameraRig.prototype)
  rig.firstYaw = 0
  rig.firstPitch = -0.12
  rig.thirdYaw = 0.35
  rig.thirdPitch = 0.32
  rig.thirdDistance = 15
  rig.viewMode = '3d'
  rig.player = new THREE.Vector3(0, 1.7, 24)
  rig.desiredPosition = new THREE.Vector3()
  rig.desiredTarget = new THREE.Vector3()
  return rig
}

describe('CameraRig 总览投影选择', () => {
  function createProjectionRig({ freeOverviewActive, viewMode }) {
    const rig = Object.create(CameraRig.prototype)
    rig.freeOverviewActive = freeOverviewActive
    rig.viewMode = viewMode
    rig.overviewCamera = { isOrthographicCamera: true }
    rig.perspectiveCamera = { isPerspectiveCamera: true }
    return rig
  }

  it('自由视角使用透视相机（近大远小）', () => {
    const rig = createProjectionRig({ freeOverviewActive: true, viewMode: '2.5d' })
    expect(rig.getOverviewCamera()).toBe(rig.perspectiveCamera)
  })

  it('2.5D 非自由视角使用正交相机（地图编辑比例一致）', () => {
    const rig = createProjectionRig({ freeOverviewActive: false, viewMode: '2.5d' })
    expect(rig.getOverviewCamera()).toBe(rig.overviewCamera)
  })

  it('3D 视角始终使用透视相机', () => {
    const rig = createProjectionRig({ freeOverviewActive: false, viewMode: '3d' })
    expect(rig.getOverviewCamera()).toBe(rig.perspectiveCamera)
  })
})

describe('CameraRig 俯仰限制', () => {
  it('第一人称持续抬头可接近天顶（大于 80° 且不越过 90°）', () => {
    const rig = createBareRig()
    for (let i = 0; i < 3000; i += 1) rig.rotateFirst(0, -1)
    expect(rig.firstPitch).toBeGreaterThan(80 * Math.PI / 180)
    expect(rig.firstPitch).toBeLessThan(Math.PI / 2)
  })

  it('第一人称俯视下限保持 -1.25 rad 不变', () => {
    const rig = createBareRig()
    for (let i = 0; i < 3000; i += 1) rig.rotateFirst(0, 1)
    expect(rig.firstPitch).toBeCloseTo(-1.25, 6)
  })

  it('第三人称仰视钳制在 -0.05 rad，防止相机绕玩家沉到地面以下', () => {
    const rig = createBareRig()
    for (let i = 0; i < 3000; i += 1) rig.rotateThird(0, -1)
    expect(rig.thirdPitch).toBeCloseTo(-0.05, 6)
  })

  it('最大仰视配合最远相机距离，相机世界高度仍在地面（y=0）以上', () => {
    const rig = createBareRig()
    rig.thirdDistance = 32
    for (let i = 0; i < 3000; i += 1) rig.rotateThird(0, -1)
    rig.updateThirdPersonDesired()
    expect(rig.desiredPosition.y).toBeGreaterThan(0)
  })
})

describe('CameraRig 默认朝向（从北门一侧看）', () => {
  function createFakeDomElement() {
    return {
      style: {},
      clientWidth: 800,
      clientHeight: 600,
      addEventListener() {},
      removeEventListener() {},
      getRootNode() {
        return { addEventListener() {}, removeEventListener() {} }
      },
      setPointerCapture() {},
      releasePointerCapture() {},
      hasPointerCapture() { return false },
    }
  }

  function createRig(options = {}) {
    return new CameraRig(THREE, createFakeDomElement(), options)
  }

  function assertNorthFacingCamera(rig, message) {
    const direction = rig.camera.getWorldDirection(new THREE.Vector3())
    expect(rig.camera.position.z, message + ' 相机在目标北侧').toBeLessThan(0)
    expect(direction.z, message + ' 朝南看').toBeGreaterThan(0)
    expect(direction.x, message + ' 正对南侧').toBeCloseTo(0, 6)
  }

  it('2.5D / 3D 初始总览均位于校园北侧并朝南看，固定跟随方位同为北侧', () => {
    for (const viewMode of ['2.5d', '3d']) {
      const rig = createRig({ viewMode })
      try {
        expect(rig.camera.position.x).toBeCloseTo(0, 6)
        expect(rig.camera.position.y).toBeCloseTo(145, 6)
        assertNorthFacingCamera(rig, viewMode)
        expect(rig.fixed2dYaw).toBeCloseTo(Math.PI, 6)
      } finally {
        rig.dispose()
      }
    }
  })

  it('applyIsometricOrientation 重置视角时同样回到北侧朝南', () => {
    const rig = createRig({ viewMode: '3d' })
    try {
      rig.camera.position.set(0, 145, 145)
      rig.camera.lookAt(0, 0, 0)
      rig.applyIsometricOrientation()
      expect(rig.camera.position.z).toBeCloseTo(-145, 6)
      assertNorthFacingCamera(rig, 'applyIsometricOrientation')
    } finally {
      rig.dispose()
    }
  })

  it('focusBounds 以内容包络中心为目标，将总览相机放在其北侧（-Z）', () => {
    for (const viewMode of ['2.5d', '3d']) {
      const rig = createRig({ viewMode, metricScene: true })
      try {
        rig.focusBounds(1600, 1010, 0, 0, { immediate: true })
        const span = Math.max(1010, 1600 / rig.aspect, 20) * 1.15
        expect(rig.desiredPosition.z).toBeCloseTo(-span * 0.78, 6)
        expect(rig.camera.position.z).toBeCloseTo(-span * 0.78, 6)
        expect(rig.camera.position.y).toBeCloseTo(span * 0.78, 6)
        assertNorthFacingCamera(rig, viewMode + ' focusBounds')
      } finally {
        rig.dispose()
      }
    }
  })

  it('3D 总览切换到 2.5D 时固定到北侧朝南，不再继承南侧机位', () => {
    const rig = createRig({ viewMode: '3d' })
    try {
      rig.focusBounds(1600, 1010, 100, 200, { immediate: true })
      rig.camera.position.set(100, 906, 1106)
      rig.camera.lookAt(100, 0, 200)
      rig.setViewMode('2.5d')
      expect(rig.camera).toBe(rig.overviewCamera)
      expect(rig.camera.position.x).toBeCloseTo(100, 6)
      expect(rig.camera.position.z).toBeLessThan(200)
      expect(rig.orbit.target.z).toBeCloseTo(200, 6)
      const direction = rig.camera.getWorldDirection(new THREE.Vector3())
      expect(direction.z).toBeGreaterThan(0)
    } finally {
      rig.dispose()
    }
  })

  it('从跟随切回总览时目标北侧机位（target.z - overviewHeight）', () => {
    const rig = createRig({ viewMode: '2.5d', metricScene: true })
    try {
      rig.focusBounds(1600, 1010, 0, 0, { immediate: true })
      rig.player.set(0, 1.7, 100)
      rig.setMode('thirdPerson')
      rig.setMode('overview')
      const target = rig.desiredTarget
      expect(rig.desiredPosition.z).toBeCloseTo(target.z - rig.overviewHeight, 6)
      expect(rig.desiredPosition.y).toBeCloseTo(target.y + rig.overviewHeight, 6)
    } finally {
      rig.dispose()
    }
  })

  it('2.5D 跟随相机位于玩家北侧朝南，屏幕上方为南', () => {
    const rig = createRig({ viewMode: '2.5d', metricScene: true })
    try {
      rig.focusBounds(1600, 1010, 0, 0, { immediate: true })
      rig.player.set(0, 1.7, 100)
      rig.setMode('thirdPerson')
      rig.updateThirdPersonDesired()
      expect(rig.thirdYaw).toBeCloseTo(Math.PI, 6)
      expect(rig.desiredPosition.x).toBeCloseTo(rig.player.x, 6)
      expect(rig.desiredPosition.z).toBeLessThan(rig.player.z)
      const direction = rig.desiredTarget.clone().sub(rig.desiredPosition)
      expect(direction.z).toBeGreaterThan(0)
    } finally {
      rig.dispose()
    }
  })
})

describe('CameraRig 米制参考场景（1 世界单位 = 1 m）适配', () => {
  function createMetricBareRig() {
    const rig = Object.create(CameraRig.prototype)
    rig.metricScene = true
    rig.freeOverviewActive = false
    rig.viewMode = '2.5d'
    rig.overviewSpan = 1161
    rig.sceneSpan = 1161
    rig.overviewHeight = 906
    rig.followVisibleHeight = 30
    rig.thirdYaw = 0
    rig.thirdPitch = 1.08
    rig.thirdDistance = 34
    rig.player = new THREE.Vector3(0, 1.7, 0)
    rig.desiredPosition = new THREE.Vector3()
    rig.desiredTarget = new THREE.Vector3()
    rig.overviewCamera = {
      isOrthographicCamera: true,
      zoom: 1,
      near: 0.5,
      far: 3200,
      updateProjectionMatrix() { this.updated = (this.updated || 0) + 1 },
    }
    rig.perspectiveCamera = {
      isPerspectiveCamera: true,
      near: 0.5,
      far: 3200,
      updateProjectionMatrix() { this.updated = (this.updated || 0) + 1 },
    }
    rig.camera = rig.overviewCamera
    return rig
  }

  it('2.5D 跟随视野按真实米制定标（默认纵向约 30 m），不随总览跨度放大', () => {
    const rig = createMetricBareRig()
    rig.updateThirdPersonDesired()
    const visibleHeight = rig.overviewSpan / rig.overviewCamera.zoom
    expect(visibleHeight).toBeCloseTo(30, 6)
  })

  it('3D 跟随默认距离 28 m，2.5D 仍为 34 m；旧校园默认保持 15 m', () => {
    const metric = Object.create(CameraRig.prototype)
    metric.metricScene = true
    metric.viewMode = '3d'
    expect(metric.defaultThirdDistance('3d')).toBe(28)
    expect(metric.defaultThirdDistance('2.5d')).toBe(34)
    const legacy = Object.create(CameraRig.prototype)
    legacy.metricScene = false
    legacy.viewMode = '3d'
    expect(legacy.defaultThirdDistance('3d')).toBe(15)
    expect(legacy.defaultThirdDistance('2.5d')).toBe(34)
  })

  it('Orbit 距离/缩放上限随总览跨度放大，旧场景限制不变', () => {
    const rig = createMetricBareRig()
    rig.orbit = { minDistance: 24, maxDistance: 190, minZoom: 0.55, maxZoom: 2.8 }
    rig.applyOrbitSpanLimits(1161)
    expect(rig.orbit.maxDistance).toBeGreaterThanOrEqual(1161 * 3)
    expect(rig.orbit.maxZoom).toBeGreaterThan(20)
    expect(rig.orbit.minDistance).toBeLessThanOrEqual(60)

    const legacy = createMetricBareRig()
    legacy.metricScene = false
    legacy.orbit = { minDistance: 24, maxDistance: 190, minZoom: 0.55, maxZoom: 2.8 }
    legacy.applyOrbitSpanLimits(1161)
    expect(legacy.orbit.maxDistance).toBe(190)
    expect(legacy.orbit.maxZoom).toBe(2.8)
  })

  it('米制相机裁剪面按距离调整：千米级总览抬高 near 保持深度精度、far 覆盖校园', () => {
    const rig = createMetricBareRig()
    rig.updateCameraClipping(1281)
    expect(rig.perspectiveCamera.near).toBeGreaterThan(30)
    expect(rig.perspectiveCamera.far).toBeGreaterThanOrEqual(1161 * 6)
    expect(rig.overviewCamera.far).toBeGreaterThanOrEqual(1161 * 6)
    // 近景/第一人称恢复较小 near，保证贴近角色与建筑时不裁切。
    rig.updateCameraClipping(1)
    expect(rig.perspectiveCamera.near).toBeCloseTo(0.1, 6)
    // 旧场景（非 metricScene）不调整原有 near/far。
    const legacy = createMetricBareRig()
    legacy.metricScene = false
    legacy.updateCameraClipping(1281)
    expect(legacy.perspectiveCamera.near).toBe(0.5)
    expect(legacy.perspectiveCamera.far).toBe(3200)
  })
})
