import {
  CanvasTexture, Color, CustomBlending, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, HalfFloatType, LatheGeometry, MathUtils,
  Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NeutralToneMapping, Object3D, OneFactor, OneMinusSrcAlphaFactor, Path,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, RepeatWrapping, RingGeometry, Scene, SRGBColorSpace, Texture, Vector2, Vector3,
  WebGLRenderer, WebGLRenderTarget,
} from 'three'
import type { BufferGeometry } from 'three'
import { cameraDistance, nameSpot, slot, view } from './thali-layout'

// Open katoris come from `cuisines`. A cart shows `lids` covered ones instead, because its dishes have no pictures.
export type ThaliState = { cuisines: string[]; lids: number; lit?: number; closed: boolean; busy: boolean }

const mostLids = 6
const pictures = import.meta.glob<string>('./assets/katori/*.webp', { eager: true, query: '?url', import: 'default' })
const pictureOf = (cuisine: string) => pictures[`./assets/katori/${cuisine.toLowerCase().replaceAll(' ', '-')}.webp`]

type Food = { color: string; gloss: number; dome: number; relief: number }
const foods: Record<string, Food> = {
  'South Indian': { color: '#b4783a', gloss: 0.7, dome: 0.06, relief: 0.05 },
  'North Indian': { color: '#b95f18', gloss: 0.75, dome: 0.06, relief: 0.05 },
  Chinese: { color: '#aa732a', gloss: 0.4, dome: 0.15, relief: 0.07 },
  Biryani: { color: '#ab772d', gloss: 0.12, dome: 0.16, relief: 0.07 },
  'Street Food': { color: '#b98a45', gloss: 0.15, dome: 0.16, relief: 0.07 },
  Seafood: { color: '#b0561c', gloss: 0.75, dome: 0.06, relief: 0.05 },
  Desserts: { color: '#6b2f12', gloss: 1, dome: 0.05, relief: 0.07 },
  Healthy: { color: '#a59a5c', gloss: 0.2, dome: 0.14, relief: 0.07 },
}
const plainFood: Food = { color: '#a8743a', gloss: 0.4, dome: 0.1, relief: 0.07 }

const { damp, lerp, smoothstep, degToRad, clamp } = MathUtils
const foodRadius = 0.775
const foodLevel = 0.5

// Turned metal: an outline with rounded corners, spun around the middle. Outlines run from the underside, over the rim, to the inside.
type Corner = [x: number, y: number, radius?: number]
function spin(corners: Corner[], steps: number, around: number, shade: (x: number, y: number, along: number) => number) {
  const path = new Path()
  path.moveTo(corners[0][0], corners[0][1])
  corners.slice(1).forEach(([x, y, radius = 0], index) => {
    const next = corners[index + 2]
    if (!next || !radius) return void path.lineTo(x, y)
    const toward = ([tx, ty]: Corner) => {
      const length = Math.hypot(tx - x, ty - y)
      const reach = Math.min(radius, length / 2) / length
      return [x + (tx - x) * reach, y + (ty - y) * reach] as const
    }
    path.lineTo(...toward(corners[index]))
    path.quadraticCurveTo(x, y, ...toward(next))
  })
  const points = path.getSpacedPoints(steps)
  points.forEach((point) => { point.x = Math.max(0.0005, point.x) })
  const geometry = new LatheGeometry(points, around)
  const { position, uv } = geometry.attributes
  const shades = new Float32Array(position.count * 3)
  for (let index = 0; index < position.count; index++) {
    const value = shade(Math.hypot(position.getX(index), position.getZ(index)), position.getY(index), uv.getY(index))
    shades.fill(value, index * 3, index * 3 + 3)
  }
  geometry.setAttribute('color', new Float32BufferAttribute(shades, 3))
  return geometry
}

function drawn(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  return new CanvasTexture(canvas)
}

// Fine rings left by polishing. The same pattern on every visit.
function brushed() {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const texture = drawn(4, 2048, (context) => {
    let drift = 0
    for (let row = 0; row < 2048; row++) {
      drift = drift * 0.9 + (random() - 0.5) * 0.3
      const tone = Math.round(205 + drift * 22 + (random() - 0.5) * 34)
      context.fillStyle = `rgb(${tone} ${tone} ${tone})`
      context.fillRect(0, row, 4, 1)
    }
  })
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.anisotropy = 8
  return texture
}

function softSpot(color: string, stops: [number, number][]) {
  return drawn(128, 128, (context) => {
    const glow = context.createRadialGradient(64, 64, 0, 64, 64, 64)
    for (const [offset, alpha] of stops) glow.addColorStop(offset, `rgb(${color} / ${alpha})`)
    context.fillStyle = glow
    context.fillRect(0, 0, 128, 128)
  })
}

// Steel only shows what surrounds it: a large window at the back left, a dark right side and a pale table.
function studio() {
  const room = new Scene()
  room.background = new Color('#3a3639')
  const panel = (color: string, strength: number, width: number, height: number, ...at: [number, number, number]) => {
    const mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(strength), side: DoubleSide }))
    mesh.position.set(...at)
    mesh.lookAt(0, 0, 0)
    room.add(mesh)
  }
  panel('#f4f7fb', 2.5, 9, 6, -6, 7, -6)
  panel('#dfe5ec', 0.75, 8, 5, 3, 9, -5)
  panel('#fff4e6', 1.9, 3, 7, -9, 3, 3)
  panel('#fff7ee', 0.9, 8, 4, 1, 6, 9)
  panel('#8b9094', 2.3, 30, 30, 0, -7, 0)
  panel('#0c0a0c', 1, 6, 9, 9, 2, 0)
  return room
}

// Domes are sampled from an ellipse, because straight runs between corners make them look like cones.
const dome = (radius: number, base: number, height: number, until: number): Corner[] => Array.from({ length: 16 }, (_, index) => {
  const x = lerp(radius, until, Math.sin(((index + 1) / 16) * Math.PI / 2))
  return [x, base + height * Math.sqrt(1 - (x / radius) ** 2)]
})

// `onPlace` reports where each katori's name belongs whenever the picture changes.
export function createThali(canvas: HTMLCanvasElement, initial: ThaliState, onPlace?: (index: number, transform: string) => void) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
  const gl = renderer.getContext()
  const details = gl.getExtension('WEBGL_debug_renderer_info')
  // Drawing metal on the CPU takes a fifth of a second a frame and makes the whole page stutter.
  if (/swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(details?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))) {
    renderer.dispose()
    throw new Error('No GPU')
  }
  renderer.toneMapping = NeutralToneMapping
  renderer.toneMappingExposure = 1
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const owned: { dispose(): void }[] = []
  const own = <T extends { dispose(): void }>(resource: T) => { owned.push(resource); return resource }
  let gone = false

  const scene = new Scene()
  const generator = new PMREMGenerator(renderer)
  const room = studio()
  scene.environment = own(generator.fromScene(room, 0.02, 0.1, 100, { size: 128 })).texture
  generator.dispose()
  room.traverse((object) => {
    if (object instanceof Mesh) { object.geometry.dispose(); object.material.dispose() }
  })
  const key = new DirectionalLight('#fff3e2', 2.5)
  key.position.set(-4.5, 7.5, -2.5)
  scene.add(key)

  const camera = new PerspectiveCamera(view.fov, 1, 0.1, 60)
  const rings = own(brushed())
  const satin = own(new MeshPhysicalMaterial({
    color: '#b9bdc1', metalness: 1, roughness: 0.42, vertexColors: true,
    // Polishing rings run around the metal, so highlights stretch outwards from the middle.
    anisotropy: 0.42, anisotropyRotation: Math.PI / 2, roughnessMap: rings, bumpMap: rings, bumpScale: 0.04,
  }))
  const polished = own(new MeshStandardMaterial({ color: '#d3d6d9', metalness: 1, roughness: 0.24, vertexColors: true, roughnessMap: rings }))

  const plate = new Mesh(own(spin([
    [0, 0], [2.86, 0, 0.12], [3.04, 0.36, 0.03], [3.16, 0.36, 0.05], [3.2, 0.42, 0.05], [3.13, 0.475, 0.06], [3.0, 0.45, 0.06], [2.82, 0.05, 0.26], [0, 0.05],
  ], 220, 144, (x, y, along) => along > 0.5 && y < 0.36 ? lerp(0.62, 1, smoothstep(Math.abs(x - 2.84), 0, 0.42)) : along < 0.45 ? 0.55 : 1)), satin)
  scene.add(plate)

  const bowl = own(spin([
    [0, 0], [0.5, 0, 0.09], [0.73, 0.24, 0.3], [0.795, 0.6, 0.03], [0.835, 0.61, 0.03], [0.842, 0.65, 0.03], [0.805, 0.672, 0.04], [0.772, 0.64, 0.05], [0.7, 0.24, 0.3], [0.48, 0.04, 0.09], [0, 0.04],
  ], 72, 60, (_x, y, along) => along < 0.5 ? lerp(0.45, 1, smoothstep(y, 0, 0.3)) : lerp(0.55, 1, smoothstep(y, foodLevel - 0.02, 0.64))))
  const lidShape = own(spin([
    [0, 0.6], [0.76, 0.6, 0.02], [0.8, 0.665, 0.02], [0.872, 0.665, 0.02], [0.882, 0.69, 0.02], [0.85, 0.71, 0.03], [0.8, 0.725, 0.02], ...dome(0.78, 0.735, 0.1, 0.07),
    [0.06, 0.87, 0.02], [0.105, 0.9, 0.03], [0.105, 0.945, 0.03], [0.05, 0.965, 0.03], [0, 0.967],
  ], 84, 60, (_x, y) => y < 0.66 ? 0.4 : 1))
  const cover = new Mesh(own(spin([
    [2.9, 0.44], [2.98, 0.46, 0.02], [3.0, 0.5, 0.03], [2.93, 0.56, 0.05], ...dome(2.9, 0.58, 1.75, 0.16),
    [0.12, 2.42, 0.04], [0.13, 2.48, 0.05], [0.27, 2.56, 0.08], [0.27, 2.7, 0.09], [0.12, 2.77, 0.08], [0, 2.775],
  ], 160, 128, (_x, y) => lerp(0.6, 1, smoothstep(y, 0.44, 0.8)))), own(new MeshStandardMaterial({
    color: '#e6e8ea', metalness: 1, roughness: 0.4, vertexColors: true, roughnessMap: rings, envMapIntensity: 2.1,
  })))
  scene.add(cover)

  const flat = own(new PlaneGeometry(1, 1))
  const shadowSpot = own(softSpot('20 14 10', [[0, 1], [0.6, 0.9], [0.72, 0.5], [0.86, 0.16], [1, 0]]))
  const shadowOn = (y: number, order: number) => {
    const mesh = new Mesh(flat, own(new MeshBasicMaterial({ map: shadowSpot, transparent: true, depthWrite: false })))
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = y
    mesh.renderOrder = order
    scene.add(mesh)
    return mesh
  }
  const ground = shadowOn(-0.02, -1)
  ground.position.set(0, -0.02, 0.36)
  ground.scale.set(6.9, 7.1, 1)
  ground.material.opacity = 0.42

  // The big thali is the most expensive thing to draw and never changes, so it is drawn once per size and reused as a picture.
  const print = own(new WebGLRenderTarget(1, 1, { samples: 4, type: HalfFloatType }))
  const backdrop = new Mesh(flat, own(new MeshBasicMaterial({
    map: print.texture, depthTest: false, depthWrite: false, dithering: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
  })))
  backdrop.renderOrder = -10
  backdrop.position.z = -30
  camera.add(backdrop)
  scene.add(camera)
  let printed = false
  let prepared = false

  function draw() {
    const open = shown.closed === 0
    if (open && !printed) {
      const others = scene.children.filter((object) => object.visible && object !== plate && object !== ground && object !== key && object !== key.target)
      others.forEach((object) => { object.visible = false })
      plate.visible = ground.visible = true
      renderer.setRenderTarget(print)
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      others.forEach((object) => { object.visible = true })
      printed = true
    }
    plate.visible = ground.visible = !open
    backdrop.visible = open
    renderer.render(scene, camera)
  }

  function buildFood(cuisine: string) {
    const { color, gloss, dome, relief } = foods[cuisine] ?? plainFood
    const geometry = own(new RingGeometry(0.0005, foodRadius, 72, 36).rotateX(-Math.PI / 2)) as BufferGeometry
    const { position, normal } = geometry.attributes
    const shape = (heights?: (u: number, v: number) => number) => {
      const heightAt = (x: number, z: number) => {
        const edge = Math.min(1, Math.hypot(x, z) / foodRadius)
        const bump = heights ? heights(x / foodRadius / 2 + 0.5, z / foodRadius / 2 + 0.5) * relief * (1 - smoothstep(edge, 0.8, 1)) : 0
        return foodLevel + dome * (1 - edge ** 2.6) + bump
      }
      const slope = new Vector3()
      const gap = 0.012
      for (let index = 0; index < position.count; index++) {
        const x = position.getX(index)
        const z = position.getZ(index)
        position.setY(index, heightAt(x, z))
        slope.set(heightAt(x - gap, z) - heightAt(x + gap, z), gap * 2, heightAt(x, z - gap) - heightAt(x, z + gap)).normalize()
        normal.setXYZ(index, slope.x, slope.y, slope.z)
      }
      position.needsUpdate = normal.needsUpdate = true
    }
    shape()
    // The food darkens where it meets the steel.
    const shades = Array.from({ length: position.count }, (_, index) =>
      lerp(1, 0.38, smoothstep(Math.hypot(position.getX(index), position.getZ(index)) / foodRadius, 0.72, 1)))
    geometry.setAttribute('color', new Float32BufferAttribute(shades.flatMap((shade) => [shade, shade, shade]), 3))
    // A one-colour picture holds the place, so the shader does not have to be built again when the photo arrives.
    const plain = own(drawn(2, 2, (context) => { context.fillStyle = color; context.fillRect(0, 0, 2, 2) }))
    plain.colorSpace = SRGBColorSpace
    const material = own(new MeshPhysicalMaterial({
      map: plain, bumpMap: plain, vertexColors: true, roughness: lerp(0.78, 0.42, gloss), clearcoat: gloss * 0.7, clearcoatRoughness: lerp(0.4, 0.14, gloss), envMapIntensity: 1.35,
    }))

    const url = pictureOf(cuisine)
    if (url) {
      const picture = new Image()
      picture.src = url
      picture.decode().then(() => {
        if (gone) return
        const size = 88
        const small = document.createElement('canvas')
        small.width = small.height = size
        const context = small.getContext('2d', { willReadFrequently: true })!
        context.imageSmoothingQuality = 'high'
        context.drawImage(picture, 0, 0, size, size)
        const { data } = context.getImageData(0, 0, size, size)
        const light = Float32Array.from({ length: size * size }, (_, index) => (data[index * 4] * 0.4 + data[index * 4 + 1] * 0.5 + data[index * 4 + 2] * 0.1) / 255)
        const middle = light.reduce((sum, value) => sum + value, 0) / light.length
        shape((u, v) => {
          const x = clamp(u * size - 0.5, 0, size - 1.001)
          const y = clamp(v * size - 0.5, 0, size - 1.001)
          const at = Math.floor(y) * size + Math.floor(x)
          return lerp(lerp(light[at], light[at + 1], x % 1), lerp(light[at + size], light[at + size + 1], x % 1), y % 1) - middle
        })
        const texture = own(new Texture(picture))
        texture.colorSpace = SRGBColorSpace
        texture.anisotropy = 8
        texture.needsUpdate = true
        material.map = material.bumpMap = texture
        material.bumpScale = lerp(1.5, 0.6, gloss)
        schedule()
      }).catch(() => {
        // The plain food colour stays.
      })
    }
    return { geometry, material }
  }
  const pantry = new Map<string, ReturnType<typeof buildFood>>()

  type Katori = {
    key: string; group: Group; lid?: Mesh; shadow: ReturnType<typeof shadowOn>
    goal: { angle: number; radius: number; size: number }; angle: number; radius: number; size: number; raise: number; pop: { speed: number }
  }
  const katoris: Katori[] = []

  function buildKatori(key: string, cuisine?: string): Katori {
    const group = new Group()
    const body = new Mesh(bowl, polished)
    group.add(body)
    let lid: Mesh | undefined
    if (cuisine) {
      const food = pantry.get(cuisine) ?? buildFood(cuisine)
      pantry.set(cuisine, food)
      const surface = new Mesh(food.geometry, food.material)
      group.add(surface)
    } else {
      lid = new Mesh(lidShape, polished)
      group.add(lid)
    }
    scene.add(group)
    return { key, group, lid, shadow: shadowOn(0.062, 1), goal: { angle: 0, radius: 0, size: 1 }, angle: 0, radius: 0, size: 0, raise: 0, pop: { speed: 0 } }
  }

  const vapour = own(softSpot('255 250 246', [[0, 1], [0.45, 0.45], [1, 0]]))
  const steam = Array.from({ length: 6 }, () => {
    const puff = new Mesh(flat, own(new MeshBasicMaterial({ map: vapour, transparent: true, opacity: 0, depthWrite: false })))
    puff.renderOrder = 3
    scene.add(puff)
    return puff
  })

  let target = initial
  let places: Katori[] = []
  let frame = 0
  let previous = 0
  let clock = 0
  let visible = true
  let turnGoal = 0
  const dial = { speed: 0 }
  const shown = { turn: 0, closed: initial.closed ? 1 : 0, busy: 0 }

  function arrange(first = false) {
    const lids = Math.min(mostLids, target.lids)
    const wanted = lids ? Array.from({ length: lids }, (_, index) => `lid ${index}`) : target.cuisines
    places = wanted.map((key, index) => {
      let katori = katoris.find((entry) => entry.key === key)
      const { angle, radius, size } = slot(wanted.length, index)
      if (!katori) {
        katori = buildKatori(key, lids ? undefined : key)
        Object.assign(katori, { angle, radius, size: first ? size : 0 })
        katoris.push(katori)
      }
      katori.goal = { angle, radius, size }
      return katori
    })
    for (const katori of katoris) if (!places.includes(katori)) katori.goal.size = 0
    const lit = target.lit === undefined ? undefined : places[target.lit]
    // The shorter way round, so a jump from the last katori to the first does not spin the whole thali.
    const goal = still.matches ? turnGoal : -(lit?.goal.angle ?? 0)
    turnGoal = goal + Math.round((turnGoal - goal) / (Math.PI * 2)) * Math.PI * 2
  }

  function pose() {
    const covered = shown.closed > 0.995
    for (const { group, lid, shadow, angle, radius, size, raise } of katoris) {
      const x = Math.sin(angle + shown.turn) * radius
      const z = Math.cos(angle + shown.turn) * radius
      const lift = Math.max(0, raise)
      group.visible = shadow.visible = !covered && size > 0.01
      group.position.set(x, 0.055 + lift * 0.62 + Math.max(0, 1 - size) * 0.5, z + lift * 0.1)
      group.rotation.set(lift * 0.24, angle + shown.turn, 0)
      group.scale.setScalar(lerp(0.6, 1, size) * (1 + lift * 0.1))
      if (lid) {
        const phase = Math.sin(clock * 2.4 + angle)
        lid.position.y = shown.busy * (0.16 + phase * 0.03)
        lid.rotation.z = shown.busy * (0.07 + phase * 0.02)
      }
      // Window light from the back left pushes shadows to the front right. They spread and fade as a katori rises.
      shadow.position.set(x + 0.07 + lift * 0.28, 0.062, z + 0.06 + lift * 0.22)
      shadow.scale.setScalar(1.86 * size + lift * 0.7)
      shadow.material.opacity = Math.min(1, size) * lerp(0.92, 0.5, lift)
    }
    cover.visible = shown.closed > 0.01
    cover.position.y = (1 - smoothstep(shown.closed, 0, 1)) * 5
    steam.forEach((puff, index) => {
      const age = (clock * 0.34 + index / steam.length) % 1
      const source = places[index % Math.max(1, places.length)]
      puff.visible = shown.busy > 0.01 && !covered && Boolean(source)
      if (!puff.visible) return
      puff.material.opacity = Math.sin(age * Math.PI) * 0.2 * shown.busy
      puff.position.set(source.group.position.x + Math.sin(index * 2.4 + age * 3) * 0.16, 0.8 + age * 1.5, source.group.position.z)
      puff.scale.setScalar(0.5 + age * 0.9)
      puff.quaternion.copy(camera.quaternion)
    })
    // The distance stays the same and only the zoom changes, so the still picture matches at every size.
    camera.zoom = view.tall / Math.max(lerp(view.tall, 7.1, shown.closed), view.wide / camera.aspect)
    camera.updateProjectionMatrix()
    const middle = lerp(view.middle, 1.05, shown.closed)
    const tilt = degToRad(view.tilt)
    camera.position.set(0, middle + Math.sin(tilt) * cameraDistance, Math.cos(tilt) * cameraDistance)
    camera.lookAt(0, middle, 0)
    camera.updateMatrixWorld()
    const tall = (60 * Math.tan(degToRad(camera.fov / 2))) / camera.zoom
    backdrop.scale.set(tall * camera.aspect, tall, 1)
    places.forEach(({ group: { position: { x, y, z } } }, index) => onPlace?.(index, nameSpot(x, y, z, canvas.clientWidth, canvas.clientHeight)))
  }

  function step(now: number) {
    frame = 0
    const delta = previous ? Math.min(0.05, (now - previous) / 1000) : 1 / 60
    previous = now
    let moving = false
    const approach = (value: number, goal: number, speed: number) => {
      if (value === goal) return goal
      const next = still.matches ? goal : damp(value, goal, speed, delta)
      if (Math.abs(next - goal) < 0.0015) return goal
      moving = true
      return next
    }
    // Like a dial with stops: the thali runs slightly past each katori and settles back, and the katori pops up.
    const spring = (value: number, goal: number, motion: { speed: number }, pull: number, drag: number) => {
      if (still.matches || (Math.abs(goal - value) < 0.0015 && Math.abs(motion.speed) < 0.01)) {
        motion.speed = 0
        return goal
      }
      moving = true
      for (let part = 0; part < 4; part++) {
        motion.speed += ((goal - value) * pull - motion.speed * drag) * delta / 4
        value += motion.speed * delta / 4
      }
      return value
    }
    shown.turn = spring(shown.turn, turnGoal, dial, 62, 11.5)
    shown.closed = approach(shown.closed, target.closed ? 1 : 0, 3.4)
    shown.busy = still.matches ? 0 : approach(shown.busy, target.busy ? 1 : 0, 3)
    const lit = target.lit === undefined ? undefined : places[target.lit]
    for (const katori of [...katoris]) {
      katori.angle = approach(katori.angle, katori.goal.angle, 6)
      katori.radius = approach(katori.radius, katori.goal.radius, 6)
      katori.size = approach(katori.size, katori.goal.size, 7)
      katori.raise = spring(katori.raise, katori === lit ? 1 : 0, katori.pop, 95, katori === lit ? 12 : 19)
      if (!katori.size && !katori.goal.size) {
        scene.remove(katori.group, katori.shadow)
        katoris.splice(katoris.indexOf(katori), 1)
      }
    }
    if (shown.busy) clock += delta
    pose()
    draw()
    if (moving || shown.busy) schedule()
    else previous = 0
  }

  function schedule() {
    if (!frame && visible && !gone && prepared) frame = requestAnimationFrame(step)
  }

  arrange(true)
  // Shaders are built in the background, so the page stays responsive until the first picture is ready.
  const build = (objects: Object3D[]) => objects.map((object) => renderer.compileAsync(object, camera, scene))
  renderer.setRenderTarget(print)
  const builds = build([plate, ground])
  renderer.setRenderTarget(null)
  if (initial.closed) builds.push(...build([plate, cover]))
  const ready = Promise.all([...builds, ...build([backdrop, ...places.flatMap(({ group, shadow }) => [group, shadow])])]).then(() => {
    prepared = true
    schedule()
  })
  const pixels = new Vector2()
  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    renderer.setPixelRatio(Math.min(1.5, devicePixelRatio))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    renderer.getDrawingBufferSize(pixels)
    // Drawn larger than it is shown, which smooths the bright rim.
    const finer = clamp(1700 / Math.max(pixels.x, pixels.y), 1, 2)
    print.setSize(Math.round(pixels.x * finer), Math.round(pixels.y * finer))
    printed = false
    schedule()
  })
  resize.observe(canvas)
  const sight = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    previous = 0
    schedule()
  })
  sight.observe(canvas)
  const refresh = () => { arrange(); schedule() }
  still.addEventListener('change', refresh)

  return {
    ready,
    update(next: ThaliState) { target = next; refresh() },
    // Follows the finger. The next update settles on a katori again.
    turnBy(angle: number) {
      turnGoal = shown.turn += angle
      dial.speed = 0
      schedule()
    },
    front() {
      const depth = (katori: Katori) => Math.cos(katori.goal.angle + shown.turn)
      return places.length ? places.indexOf(places.reduce((best, katori) => depth(katori) > depth(best) ? katori : best)) : undefined
    },
    // The katori under a point given in fractions of the canvas, or undefined.
    katoriAt(x: number, y: number) {
      const spot = new Vector3()
      const near = places.map((katori, index) => {
        spot.copy(katori.group.position).setY(katori.group.position.y + 0.5).project(camera)
        return { index, away: Math.hypot((spot.x / 2 + 0.5 - x) * camera.aspect, 0.5 - spot.y / 2 - y) }
      }).sort((a, b) => a.away - b.away)[0]
      const reach = 0.85 * camera.zoom / (2 * Math.tan(degToRad(camera.fov / 2)) * cameraDistance)
      return near && near.away < reach ? near.index : undefined
    },
    dispose() {
      gone = true
      cancelAnimationFrame(frame)
      resize.disconnect()
      sight.disconnect()
      still.removeEventListener('change', refresh)
      katoris.forEach(({ shadow }) => shadow.material.dispose())
      owned.forEach((resource) => resource.dispose())
      renderer.dispose()
    },
  }
}
