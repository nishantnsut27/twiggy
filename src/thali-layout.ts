// Where things sit on the thali. The 3D scene, the still picture and the name buttons all use these numbers, so they line up.
export const view = { fov: 24, tilt: 56, middle: 0.3, tall: 6.3, wide: 6.8 }
const radians = Math.PI / 180
const focus = view.tall / 2 / Math.tan((view.fov / 2) * radians)
export const cameraDistance = focus + 1.2

export function slot(count: number, index: number) {
  return {
    angle: count === 2 ? Math.PI / 2 + index * Math.PI : (index / count) * Math.PI * 2,
    radius: count === 1 ? 0 : count === 2 ? 1.25 : count === 3 ? 1.5 : 1.93,
    size: count === 1 ? 1.75 : count < 4 ? 1.35 : count > 5 ? 1.09 : 1.15,
  }
}

// A name goes on the front half of its own katori, clear of the one in front of it. Pixels from the middle of the box.
export function nameSpot(x: number, y: number, z: number, width: number, height: number) {
  const up = y + 0.4 - view.middle
  const forward = z + 0.62
  const [sin, cos] = [Math.sin(view.tilt * radians), Math.cos(view.tilt * radians)]
  const scale = (Math.min(width / view.wide, height / view.tall) * focus) / (cameraDistance - up * sin - forward * cos)
  return `translate(${x * scale}px, ${(forward * sin - up * cos) * scale}px) translate(-50%, -50%)`
}

export function restingNameSpot(count: number, index: number, width: number, height: number) {
  const { angle, radius } = slot(count, index)
  return nameSpot(Math.sin(angle) * radius, 0.055, Math.cos(angle) * radius, width, height)
}
