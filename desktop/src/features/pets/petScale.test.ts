import { describe, expect, it } from 'vitest'
import { BUILTIN_PETS } from './builtinPets'
import { PET_MASCOT_SCALES, getPetMascotScale } from './petScale'

describe('petScale', () => {
  it('enlarges the crane, which is the slimmest character on the roster', () => {
    expect(getPetMascotScale('moonlit-crane')).toBe(1.5)
  })

  it('leaves every other built-in pet at their drawn size', () => {
    for (const pet of BUILTIN_PETS) {
      if (pet.id === 'moonlit-crane') continue
      expect(getPetMascotScale(pet.id)).toBe(1)
    }
  })

  it('falls back to 1 for custom or unknown ids', () => {
    expect(getPetMascotScale('custom:abc')).toBe(1)
    expect(getPetMascotScale('')).toBe(1)
  })

  it('only registers ids that exist, so a rename cannot leave a dead entry', () => {
    const ids = new Set<string>(BUILTIN_PETS.map((pet) => pet.id))
    for (const id of Object.keys(PET_MASCOT_SCALES)) expect(ids.has(id)).toBe(true)
  })
})