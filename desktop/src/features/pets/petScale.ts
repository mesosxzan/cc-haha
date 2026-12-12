/**
 * Optional display scale for a built-in pet's desktop mascot.
 *
 * Pets share one atlas contract — a 192×208 cell — so a character is not
 * automatically the same visual size as its neighbours: a slim silhouette can
 * fill most of the cell and still read as small. `moonlit-crane` is the extreme
 * case: 83% of the cell height but only 41% of its width, against 53–75% for the
 * other characters, so it carries far less visual mass at the same setting.
 *
 * The scale multiplies the mascot's rendered size only. The settings picker and
 * other previews keep the plain size, where the tile is already a fixed frame.
 * A pet without an entry renders exactly as before.
 */
export const PET_MASCOT_SCALES: Readonly<Record<string, number>> = {
  'moonlit-crane': 1.5,
}

export function getPetMascotScale(petId: string): number {
  return PET_MASCOT_SCALES[petId] ?? 1
}