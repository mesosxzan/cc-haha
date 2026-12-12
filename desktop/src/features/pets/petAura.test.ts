import { describe, expect, it } from 'vitest'
import { PET_AURAS, buildPetAuraGradient, getPetAura } from './petAura'

describe('petAura', () => {
  it('keeps every halo inside the atlas cell and low enough to stay background', () => {
    for (const aura of Object.values(PET_AURAS)) {
      expect(aura.x).toBeGreaterThan(0)
      expect(aura.x).toBeLessThan(1)
      expect(aura.y).toBeGreaterThan(0)
      expect(aura.y).toBeLessThan(1)
      expect(aura.diameter).toBeGreaterThan(0)
      // A halo wider than this stops reading as a pool of light.
      expect(aura.diameter).toBeLessThanOrEqual(1.2)
      // Below ~0.5 the sprite starts to look pasted onto a bright disc.
      expect(aura.opacity).toBeGreaterThan(0)
      expect(aura.opacity).toBeLessThanOrEqual(0.5)
      expect(aura.periodSeconds).toBeGreaterThan(2)
      expect(aura.color).toMatch(/^rgba?\(/)
    }
  })

  it('breathes slower than the pearl bloom, so the two never lock step', () => {
    const crane = getPetAura('moonlit-crane')
    expect(crane?.periodSeconds).toBe(4.6)
    expect(crane?.periodSeconds).toBeGreaterThan(2.8)
  })

  it('returns a spec only for pets that sit in a scene', () => {
    expect(getPetAura('moonlit-crane')).not.toBeNull()
    expect(getPetAura('dada-code')).toBeNull()
    expect(getPetAura('jade-dragon')).toBeNull()
    expect(getPetAura('custom:anything')).toBeNull()
  })

  it('eases the halo out instead of ending on a visible rim', () => {
    const gradient = buildPetAuraGradient('rgba(214, 232, 245, 1)')

    expect(gradient.startsWith('radial-gradient(circle, rgba(214, 232, 245, 1) 0%')).toBe(true)
    expect(gradient).toContain('rgba(214, 232, 245, 0) 68%')

    // Alpha must fall monotonically, or the halo shows banding rings.
    const alphas = [...gradient.matchAll(/rgba\(\d+, \d+, \d+, ([\d.]+)\)/g)].map((m) =>
      Number.parseFloat(m[1] ?? ''),
    )
    expect(alphas.length).toBe(5)
    expect(alphas).toEqual([...alphas].sort((a, b) => b - a))
  })

  it('scales stop alpha with the color alpha, and survives odd input', () => {
    expect(buildPetAuraGradient('rgba(1, 2, 3, 0.5)')).toContain('rgba(1, 2, 3, 0.28) 25%')
    // Anything unparsable still yields a usable gradient rather than an empty background.
    expect(buildPetAuraGradient('cool')).toBe('radial-gradient(circle, cool 0%, transparent 68%)')
  })
})
