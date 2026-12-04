// Test-only reproduction of Jim Belk's dimensionless 16-ball comparison.
// Unit radius and mass, no cloth, spin, damping, gravity or boundaries.
export function hertzBreak(timeStep) {
  const balls = [{ x: 0, y: -2, vx: 0, vy: 10 }]
  for (let row = 0; row < 5; row++)
    for (let col = 0; col <= row; col++)
      balls.push({ x: 2 * col - row, y: Math.sqrt(3) * row, vx: 0, vy: 0 })
  const accelerations = balls.map(() => ({ x: 0, y: 0 }))
  const pairForces = () => {
    for (const a of accelerations) {
      a.x = 0
      a.y = 0
    }
    for (let i = 0; i < balls.length; i++)
      for (let j = i + 1; j < balls.length; j++) {
        const dx = balls[j].x - balls[i].x,
          dy = balls[j].y - balls[i].y
        const square = dx * dx + dy * dy
        if (square >= 4) continue
        const distance = Math.sqrt(square)
        const force = (1e11 * (2 - distance) ** 1.5) / distance
        accelerations[i].x -= force * dx
        accelerations[i].y -= force * dy
        accelerations[j].x += force * dx
        accelerations[j].y += force * dy
      }
  }
  pairForces()
  // Velocity Verlet: evaluate the force again at each new position.
  for (let n = 0; n < Math.round(0.0004 / timeStep); n++) {
    for (const [i, b] of balls.entries()) {
      b.vx += 0.5 * timeStep * accelerations[i].x
      b.vy += 0.5 * timeStep * accelerations[i].y
      b.x += timeStep * b.vx
      b.y += timeStep * b.vy
    }
    pairForces()
    for (const [i, b] of balls.entries()) {
      b.vx += 0.5 * timeStep * accelerations[i].x
      b.vy += 0.5 * timeStep * accelerations[i].y
    }
  }
  const speeds = balls.map((b) => Math.hypot(b.vx, b.vy))
  const objectSum = speeds.slice(1).reduce((sum, speed) => sum + speed ** 2, 0)
  return {
    timeStep,
    dimensionlessSpeeds: speeds,
    cornerShareOfObjectTranslationalEnergy: (speeds[11] ** 2 + speeds[15] ** 2) / objectSum,
    relativeEnergyError: Math.abs(speeds.reduce((sum, speed) => sum + speed ** 2, 0) / 100 - 1),
    momentumError: Math.hypot(
      balls.reduce((sum, b) => sum + b.vx, 0),
      balls.reduce((sum, b) => sum + b.vy, 0) - 10,
    ),
  }
}
