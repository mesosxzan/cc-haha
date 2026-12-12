/**
 * Optional ambient halo drawn behind a built-in pet sprite.
 *
 * A pet sitting in a dark scene can look pasted on: the sprite carries its own
 * painted lighting, but nothing in the scene reacts to it. An aura is the other
 * half of that relationship — a soft, cool pool of light behind the character,
 * like moonlight falling on the spot it stands in. It renders *behind* the
 * sprite (z-index 0), so it reads as environment rather than as something the
 * character is holding. Pets without a spec render exactly as before.
 */
export type PetAuraSpec = Readonly<{
  /** Aura center, as a fraction of the atlas cell width. */
  x: number
  /** Aura center, as a fraction of the atlas cell height. */
  y: number
  /** Aura diameter, as a fraction of the atlas cell width. */
  diameter: number
  /** Halo color at its peak; the rim fades to transparent. */
  color: string
  /** Peak opacity, 0–1. Kept low so the halo never competes with the sprite. */
  opacity: number
  /** Seconds for one breath cycle. Slow is calm; this is a mist, not a pulse. */
  periodSeconds: number
}>

export const PET_AURAS: Readonly<Record<string, PetAuraSpec>> = {
  // Centre of mass of the crane's torso in the idle cell, so the halo sits under
  // the body instead of drifting toward the legs or the raised head.
  'moonlit-crane': {
    x: 0.478,
    y: 0.47,
    diameter: 1.06,
    color: 'rgba(214, 232, 245, 1)',
    opacity: 0.34,
    periodSeconds: 4.6,
  },
}

export function getPetAura(petId: string): PetAuraSpec | null {
  return PET_AURAS[petId] ?? null
}

/**
 * Falloff for the halo, as [percent of radius, share of peak alpha].
 *
 * The pearl bloom in petGlow.ts fades on a straight line, which is right for a
 * small highlight. At this size a straight ramp ends in a visible rim, so the
 * pool eases out on ~(1 - t)² instead and the rim disappears into the scene.
 */
const AURA_FALLOFF: ReadonlyArray<readonly [percent: number, share: number]> = [
  [0, 1],
  [25, 0.56],
  [45, 0.3],
  [58, 0.17],
  [68, 0],
]

/** Turn the aura color into the eased `radial-gradient` used for the halo. */
export function buildPetAuraGradient(color: string): string {
  const match = /^rgba?\(([^)]+)\)$/.exec(color.trim())
  const inner = match?.[1] ?? ''
  const [r, g, b, alpha = '1'] = inner.split(',').map((part) => part.trim())
  if (!r || !g || !b) return `radial-gradient(circle, ${color} 0%, transparent 68%)`

  const peak = Number.parseFloat(alpha) || 1
  const stops = AURA_FALLOFF.map(
    ([percent, share]) => `rgba(${r}, ${g}, ${b}, ${Number((peak * share).toFixed(3))}) ${percent}%`,
  )
  return `radial-gradient(circle, ${stops.join(', ')})`
}