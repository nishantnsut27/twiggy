import {
  ACESFilmicToneMapping, BoxGeometry, CanvasTexture, CapsuleGeometry, Color, CylinderGeometry, DirectionalLight, DoubleSide,
  ExtrudeGeometry, Group, InstancedMesh, LatheGeometry, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, RepeatWrapping, Scene, Shape, SphereGeometry, TorusGeometry, Vector2,
  WebGLRenderer,
} from 'three'
import type { BufferGeometry, Material } from 'three'

export type TiffinState = { tiers: number; sealed: boolean; busy: boolean }

export const maxTiers = 4
const tierHeight = 0.66
const { damp, lerp, smoothstep } = MathUtils

// Deterministic, so the food looks the same on every visit.
function randomizer(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
}

function drawTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  return new CanvasTexture(canvas)
}

function hammeredTexture() {
  const texture = drawTexture(512, 128, (context) => {
    context.fillStyle = '#808080'
    context.fillRect(0, 0, 512, 128)
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column < 20; column++) {
        const x = (column + (row % 2) / 2) * 25.6
        const y = 13 + row * 25.6
        for (const wrapped of [x, x - 512]) {
          const dent = context.createRadialGradient(wrapped, y, 0, wrapped, y, 15)
          dent.addColorStop(0, '#303030')
          dent.addColorStop(0.7, '#707070')
          dent.addColorStop(1, 'rgb(128 128 128 / 0)')
          context.fillStyle = dent
          context.fillRect(wrapped - 15, y - 15, 30, 30)
        }
      }
    }
  })
  texture.wrapS = RepeatWrapping
  texture.repeat.set(3, 1)
  texture.anisotropy = 4
  return texture
}

function glowTexture(color: string) {
  return drawTexture(128, 128, (context) => {
    const glow = context.createRadialGradient(64, 64, 0, 64, 64, 64)
    glow.addColorStop(0, `rgb(${color} / 1)`)
    glow.addColorStop(0.45, `rgb(${color} / .5)`)
    glow.addColorStop(1, `rgb(${color} / 0)`)
    context.fillStyle = glow
    context.fillRect(0, 0, 128, 128)
  })
}

const profile = (...points: [number, number][]) => new LatheGeometry(points.map(([x, y]) => new Vector2(x, y)), 72)

// Polished metal is only as good as what it reflects: two soft windows, a warm table and a dark room.
function kitchenLight() {
  const room = new Scene()
  room.background = new Color('#4a4030')
  const panel = (color: string, strength: number, width: number, height: number, x: number, y: number, z: number) => {
    const mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(strength), side: DoubleSide }))
    mesh.position.set(x, y, z)
    mesh.lookAt(0, 0, 0)
    room.add(mesh)
  }
  panel('#fff3dc', 11, 4, 6, -7, 4, 4)
  panel('#fff6e4', 3.2, 3, 3, 1.5, 1, 8)
  panel('#ffe2b0', 7, 1.6, 7, 7, 2, 2)
  panel('#fffaf0', 6, 7, 3, 0, 8, -1)
  panel('#e3bd80', 1.5, 16, 16, 0, -6, 0)
  panel('#86a893', 1.4, 5, 4, 3, 1, -8)
  return room
}

function buildFood(kind: number, own: <T extends BufferGeometry | Material>(resource: T) => T) {
  const food = new Group()
  const random = randomizer(101 + kind * 977)
  const mound = (color: string, roughness: number, height: number) => {
    const mesh = new Mesh(
      own(profile([0.92, 0], [0.8, height * 0.24], [0.6, height * 0.66], [0.3, height * 0.94], [0.001, height])),
      own(new MeshStandardMaterial({ color, roughness })),
    )
    food.add(mesh)
    return (radius: number) => height * Math.max(0, 1 - (radius / 0.92) ** 2.4)
  }
  const scatter = (
    geometry: BufferGeometry, count: number, colors: string[], surface: (radius: number) => number, roughness: number,
    spread = 0.84, upright = false,
  ) => {
    const mesh = new InstancedMesh(own(geometry), own(new MeshStandardMaterial({ roughness })), count)
    const piece = new Object3D()
    for (let index = 0; index < count; index++) {
      const radius = Math.sqrt(random()) * spread
      const angle = random() * Math.PI * 2
      piece.position.set(Math.cos(angle) * radius, surface(radius) + 0.012, Math.sin(angle) * radius)
      piece.rotation.set(upright ? 0 : Math.PI / 2 + (random() - 0.5) * 0.9, random() * Math.PI * 2, upright ? 0 : random() * Math.PI * 2)
      piece.scale.setScalar(0.85 + random() * 0.35)
      piece.updateMatrix()
      mesh.setMatrixAt(index, piece.matrix)
      mesh.setColorAt(index, new Color(colors[Math.floor(random() * colors.length)]))
    }
    food.add(mesh)
  }
  const leaf = () => new SphereGeometry(0.062, 8, 6).scale(1, 0.18, 0.55)

  if (kind === 0) {
    const surface = mound('#dfa945', 0.9, 0.2)
    scatter(new CapsuleGeometry(0.016, 0.085, 2, 6), 850, ['#fff4d8', '#fbe3ab', '#f3b63f', '#e99a22', '#fff9ea'], surface, 0.62)
    scatter(leaf(), 20, ['#3f7a35', '#5b9440'], (radius) => surface(radius) + 0.025, 0.7, 0.66)
    scatter(new SphereGeometry(0.05, 10, 8), 9, ['#a33a1c', '#c4511f'], (radius) => surface(radius) + 0.02, 0.35, 0.6)
  } else if (kind === 1) {
    const surface = mound('#3f6426', 0.42, 0.1)
    scatter(new BoxGeometry(0.17, 0.12, 0.17), 17, ['#fbf1dc', '#f5e4c2'], (radius) => surface(radius) + 0.02, 0.7, 0.68, true)
    scatter(leaf(), 10, ['#79a84a'], (radius) => surface(radius) + 0.05, 0.6, 0.6)
  } else if (kind === 2) {
    const surface = mound('#d98a1b', 0.24, 0.07)
    scatter(new SphereGeometry(0.02, 6, 5), 60, ['#4a2413', '#8c2f14'], surface, 0.5, 0.6)
    scatter(leaf(), 16, ['#3f7a35', '#5b9440'], (radius) => surface(radius) + 0.01, 0.6, 0.62)
  } else {
    mound('#8b4312', 0.12, 0.05)
    const sweet = new InstancedMesh(own(new SphereGeometry(0.23, 24, 18)), own(new MeshStandardMaterial({ color: '#7a3010', roughness: 0.22 })), 7)
    const piece = new Object3D()
    for (let index = 0; index < 7; index++) {
      const angle = (index / 6) * Math.PI * 2
      piece.position.set(index ? Math.cos(angle) * 0.55 : 0, 0.1, index ? Math.sin(angle) * 0.55 : 0)
      piece.updateMatrix()
      sweet.setMatrixAt(index, piece.matrix)
    }
    food.add(sweet)
    scatter(new BoxGeometry(0.05, 0.012, 0.016), 26, ['#8fae4a', '#d9d08c'], () => 0.3, 0.8, 0.1)
  }
  return food
}

export function createTiffin(canvas: HTMLCanvasElement, initial: TiffinState) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
  const gl = renderer.getContext()
  const details = gl.getExtension('WEBGL_debug_renderer_info')
  // Drawing metal on the CPU takes a fifth of a second a frame and makes the whole page stutter.
  if (/swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(details?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))) {
    renderer.dispose()
    throw new Error('No GPU')
  }
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const owned: { dispose(): void }[] = []
  const own = <T extends { dispose(): void }>(resource: T) => { owned.push(resource); return resource }

  const scene = new Scene()
  const generator = new PMREMGenerator(renderer)
  const room = kitchenLight()
  scene.environment = own(generator.fromScene(room, 0.035)).texture
  generator.dispose()
  room.traverse((object) => {
    if (object instanceof Mesh) { object.geometry.dispose(); object.material.dispose() }
  })
  const key = new DirectionalLight('#fff0d2', 1.6)
  key.position.set(-3, 5, 4)
  scene.add(key)

  const camera = new PerspectiveCamera(24, 1, 0.1, 40)
  const brass = own(new MeshStandardMaterial({ color: '#e2b255', metalness: 1, roughness: 0.24 }))
  const hammered = own(new MeshStandardMaterial({
    color: '#dfae52', metalness: 1, roughness: 0.3, bumpMap: own(hammeredTexture()), bumpScale: 1.5,
  }))
  const tinned = own(new MeshStandardMaterial({ color: '#d5d1c6', metalness: 1, roughness: 0.38, side: DoubleSide }))
  const wood = own(new MeshStandardMaterial({ color: '#46200f', roughness: 0.42 }))

  const wall = own(profile([0.985, 0.13], [0.997, 0.2], [1, 0.38], [0.997, 0.56], [0.985, 0.63]))
  const trim = own(profile(
    [0.001, 0], [0.88, 0], [0.9, 0.005], [0.905, 0.06], [0.96, 0.085], [1.005, 0.1], [1.005, 0.125], [0.985, 0.13],
  ))
  const rim = own(profile([0.985, 0.63], [1.012, 0.645], [1.03, 0.675], [1.03, 0.705], [1.012, 0.733], [0.98, 0.745], [0.945, 0.735]))
  const inside = own(profile([0.945, 0.735], [0.94, 0.66], [0.935, 0.16], [0.88, 0.07], [0.001, 0.06]))

  const root = new Group()
  scene.add(root)
  const tiers = Array.from({ length: maxTiers }, (_, index) => {
    const tier = new Group()
    tier.add(new Mesh(wall, hammered), new Mesh(trim, brass), new Mesh(rim, brass), new Mesh(inside, tinned))
    const food = buildFood(index, own)
    food.position.y = 0.54
    tier.add(food)
    root.add(tier)
    return { tier, food }
  })

  const foot = new Mesh(own(profile([0.001, -0.1], [1.0, -0.1], [1.05, -0.085], [1.05, -0.03], [1.0, 0], [0.001, 0])), brass)
  root.add(foot)
  const straps = [-1, 1].map((side) => {
    const strap = new Mesh(own(new BoxGeometry(0.036, 1, 0.24)), brass)
    strap.position.x = side * 1.058
    root.add(strap)
    return strap
  })

  const hinge = new Group()
  const arch = new Shape()
  arch.moveTo(-1.14, -0.08)
  arch.lineTo(-1.14, 0.62)
  arch.bezierCurveTo(-1.14, 1.12, -0.86, 1.3, -0.5, 1.3)
  arch.lineTo(0.5, 1.3)
  arch.bezierCurveTo(0.86, 1.3, 1.14, 1.12, 1.14, 0.62)
  arch.lineTo(1.14, -0.08)
  arch.lineTo(1.095, -0.08)
  arch.lineTo(1.095, 0.62)
  arch.bezierCurveTo(1.095, 1.08, 0.84, 1.25, 0.5, 1.25)
  arch.lineTo(-0.5, 1.25)
  arch.bezierCurveTo(-0.84, 1.25, -1.095, 1.08, -1.095, 0.62)
  arch.lineTo(-1.095, -0.08)
  const bail = new Mesh(own(new ExtrudeGeometry(arch, { depth: 0.16, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 2, curveSegments: 20 })), brass)
  bail.position.z = -0.08
  const grip = new Mesh(own(new CapsuleGeometry(0.085, 0.74, 6, 20)), wood)
  grip.rotation.z = Math.PI / 2
  grip.position.y = 1.275
  hinge.add(bail, grip)
  for (const side of [-1, 1]) {
    const pin = new Mesh(own(new CylinderGeometry(0.06, 0.07, 0.06, 20)), brass)
    pin.rotation.z = Math.PI / 2
    pin.position.x = side * 1.165
    hinge.add(pin)
  }
  root.add(hinge)

  const lid = new Group()
  const dome = own(profile(
    [1.0, -0.035], [1.035, -0.03], [1.045, 0], [1.03, 0.035], [0.97, 0.06], [0.9, 0.1], [0.72, 0.2], [0.45, 0.28], [0.2, 0.31], [0.001, 0.315],
  ))
  lid.add(
    new Mesh(dome, brass),
    new Mesh(own(profile([1.0, -0.035], [0.93, -0.05], [0.92, 0.02], [0.7, 0.17], [0.4, 0.26], [0.001, 0.29])), tinned),
    new Mesh(own(profile([0.09, 0.3], [0.055, 0.34], [0.05, 0.37], [0.12, 0.42], [0.135, 0.47], [0.1, 0.52], [0.04, 0.54], [0.001, 0.542])), brass),
  )
  const band = new Mesh(own(new TorusGeometry(0.7, 0.014, 8, 72)), brass)
  band.rotation.x = Math.PI / 2
  band.position.y = 0.212
  lid.add(band)
  root.add(lid)

  const flat = own(new PlaneGeometry(1, 1))
  const shadow = new Mesh(flat, own(new MeshBasicMaterial({ map: own(glowTexture('6 20 15')), transparent: true, opacity: 0.9, depthWrite: false })))
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = -0.105
  shadow.scale.set(3.9, 3.3, 1)
  shadow.renderOrder = -1
  root.add(shadow)
  const vapour = own(glowTexture('255 247 228'))
  const steam = Array.from({ length: 5 }, () => {
    const puff = new Mesh(flat, own(new MeshBasicMaterial({ map: vapour, transparent: true, opacity: 0, depthWrite: false })))
    root.add(puff)
    return puff
  })

  let target = initial
  let frame = 0
  let previous = 0
  let clock = 0
  let look = 0
  const shown = {
    tiers: tiers.map((_, index) => Number(index < Math.max(1, initial.tiers))),
    filled: initial.tiers > 0 ? 1 : 0, open: initial.sealed ? 0 : 1, busy: 0, look: 0,
  }

  function pose() {
    let top = 0
    tiers.forEach(({ tier, food }, index) => {
      const amount = shown.tiers[index]
      tier.visible = amount > 0.01
      tier.position.y = index * tierHeight + (1 - amount) * 1.5
      tier.scale.setScalar(lerp(0.7, 1, amount))
      food.scale.setScalar(index === 0 ? Math.max(0.001, shown.filled) : 1)
      const covered = (shown.tiers[index + 1] ?? 0) > 0.97
      food.visible = !covered && (index > 0 || shown.filled > 0.02)
      top += amount * tierHeight
    })
    top += 0.08
    for (const strap of straps) {
      strap.scale.y = top + 0.02
      strap.position.y = (top + 0.02) / 2 - 0.09
    }
    hinge.position.y = top - 0.1
    hinge.rotation.x = -smoothstep(shown.open, 0, 0.55) * 1.95
    const lift = smoothstep(shown.open, 0.35, 1)
    const bob = Math.sin(clock * 2.6) * 0.07 * shown.busy
    lid.position.set(lift * 0.62, top + 0.035 + lift * 0.92 + bob, -lift * 0.3)
    lid.rotation.set(-0.16 * lift, 0, -0.4 * lift + Math.sin(clock * 1.9) * 0.05 * shown.busy)
    steam.forEach((puff, index) => {
      const age = (clock * 0.38 + index / steam.length) % 1
      puff.material.opacity = Math.sin(age * Math.PI) * 0.16 * shown.busy * lift
      puff.position.set(Math.sin(index * 2.4 + age * 3) * 0.34, top + 0.05 + age * 1.35, 0.2)
      puff.scale.setScalar(0.5 + age * 0.75)
      puff.quaternion.copy(root.quaternion).invert().multiply(camera.quaternion)
    })
    const height = top + lerp(1.3, 1.62, lift)
    root.position.x = -0.2 * lift
    root.rotation.y = -0.42 + shown.look * 0.5 + Math.sin(clock * 0.9) * 0.1 * shown.busy
    // Seen from above, the depth of the tiffin adds to its height on screen.
    const size = Math.max(height * 0.91 + 0.95, 3.2 / camera.aspect)
    const distance = size / 2 / Math.tan(MathUtils.degToRad(camera.fov / 2)) + 0.9
    const middle = height / 2 - 0.1
    camera.position.set(0, middle + distance * 0.42, distance * 0.91)
    camera.lookAt(0, middle, 0)
  }

  function step(now: number) {
    frame = 0
    const delta = previous ? Math.min(0.05, (now - previous) / 1000) : 1 / 60
    previous = now
    const approach = (value: number, goal: number, speed: number) => {
      const next = still.matches ? goal : damp(value, goal, speed, delta)
      return Math.abs(next - goal) < 0.002 ? goal : next
    }
    const before = JSON.stringify(shown)
    shown.tiers = shown.tiers.map((value, index) => approach(value, index < Math.max(1, target.tiers) ? 1 : 0, 6))
    shown.filled = approach(shown.filled, target.tiers > 0 ? 1 : 0, 6)
    shown.open = approach(shown.open, target.sealed ? 0 : 1, 2.6)
    shown.busy = still.matches ? 0 : approach(shown.busy, target.busy ? 1 : 0, 3)
    shown.look = still.matches ? 0 : approach(shown.look, look, 5)
    if (shown.busy) clock += delta
    pose()
    renderer.render(scene, camera)
    if (shown.busy || JSON.stringify(shown) !== before) schedule()
    else previous = 0
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(step)
  }

  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    renderer.setPixelRatio(Math.min(2, devicePixelRatio))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    schedule()
  })
  resize.observe(canvas)
  still.addEventListener('change', schedule)

  return {
    update(next: TiffinState) { target = next; schedule() },
    lookAt(position: number) { look = position; schedule() },
    dispose() {
      cancelAnimationFrame(frame)
      resize.disconnect()
      still.removeEventListener('change', schedule)
      owned.forEach((resource) => resource.dispose())
      renderer.dispose()
    },
  }
}
