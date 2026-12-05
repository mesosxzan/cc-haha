/**
 * Optional bloom overlays drawn on top of a built-in pet sprite.
 *
 * Some characters hold a light source — the jade dragon cradles a golden pearl —
 * and an atlas frame alone cannot show it breathing. A spec anchors a soft radial
 * halo to a point inside the atlas cell, in cell-relative fractions, so it keeps
 * tracking the character at any render size. The overlay is cosmetic only: pets
 * without a spec render exactly as before.
 */
export type PetGlowSpec = Readonly<{
  /** Halo center, as a fraction of the atlas cell width. */
  x: number
  /** Halo center, as a fraction of the atlas cell height. */
  y: number
  /** Halo diameter, as a fraction of the atlas cell width. */
  diameter: number
  /** Halo color at full strength; the rim fades to transparent. */
  color: string
  /** Seconds for one breath cycle. */
  periodSeconds: number
  /**
   * Optional second beat: a short specular twinkle at the same anchor, on its own
   * slower clock so it reads as an occasional catch of light rather than a pulse.
   */
  sparkle?: Readonly<{
    /** Twinkle diameter, as a fraction of the atlas cell width. */
    diameter: number
    /** Seconds between twinkles. */
    periodSeconds: number
    /** Core color of the twinkle. */
    color: string
  }>
}>

export const PET_GLOWS: Readonly<Record<string, PetGlowSpec>> = {
  // Golden pearl held between the paws; measured from the idle cell of the atlas.
  'jade-dragon': {
    x: 0.377,
    y: 0.649,
    diameter: 0.354,
    color: 'rgba(255, 222, 148, 1)',
    periodSeconds: 2.8,
    sparkle: {
      diameter: 0.132,
      periodSeconds: 6,
      color: 'rgba(255, 250, 235, 1)',
    },
  },
}

export function getPetGlow(petId: string): PetGlowSpec | null {
  return PET_GLOWS[petId] ?? null
}
