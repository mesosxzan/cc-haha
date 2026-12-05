import { describe, expect, it } from 'vitest'
import { PET_GLOWS, getPetGlow } from './petGlow'

describe('petGlow', () => {
  it('anchors every bloom inside the atlas cell', () => {
    for (const [petId, glow] of Object.entries(PET_GLOWS)) {
      expect(petId).not.toHaveLength(0)
      expect(glow.x).toBeGreaterThan(0)
      expect(glow.x).toBeLessThan(1)
      expect(glow.y).toBeGreaterThan(0)
      expect(glow.y).toBeLessThan(1)
      expect(glow.diameter).toBeGreaterThan(0)
      expect(glow.diameter).toBeLessThan(1)
      expect(glow.periodSeconds).toBeGreaterThan(0)
      expect(glow.color).toMatch(/^rgba?\(/)
    }
  })

  it('keeps the twinkle smaller and slower than the breath it rides on', () => {
    for (const glow of Object.values(PET_GLOWS)) {
      if (!glow.sparkle) continue
      expect(glow.sparkle.diameter).toBeGreaterThan(0)
      expect(glow.sparkle.diameter).toBeLessThan(glow.diameter)
      expect(glow.sparkle.periodSeconds).toBeGreaterThan(glow.periodSeconds)
      expect(glow.sparkle.color).toMatch(/^rgba?\(/)
    }
  })

  it('returns a spec only for pets that carry a light source', () => {
    expect(getPetGlow('jade-dragon')).toMatchObject({ periodSeconds: 2.8 })
    expect(getPetGlow('dada-code')).toBeNull()
    expect(getPetGlow('custom:anything')).toBeNull()
  })
})
