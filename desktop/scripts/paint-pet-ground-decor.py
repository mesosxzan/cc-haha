#!/usr/bin/env python3
"""Paint the shallow-water reading under a built-in pet's feet.

The atlas is written after `build-builtin-pet-from-character.py`, so run this
second. Nothing is drawn on top of the character: the reflection and the glints
all land below the ground line, and only in cells that actually hold a frame.

Two things make the water read as water rather than as a shadow or a baseboard:

* a mirrored reflection of the shins, reversed below the waterline and wobbled
  a pixel per row, with a few rows thinned where a ripple passes. Toes are
  skipped, because mirroring them turns the reflection into a lump.
* four tapered glints: hairline highlights that fade out at both ends, so the
  surface never ends in a hard stroke tip.

Usage:
    python3 scripts/paint-pet-ground-decor.py \
        --atlas src/assets/pets/moonlit-crane/spritesheet.webp
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

CELL_W, CELL_H = 192, 208
COLUMNS, ROWS = 8, 11

GROUND_Y = 188               # row the feet stand on, inside the 208 cell
MIN_FRAME_PIXELS = 400       # below this a cell holds no character, only padding

WATER_INK = (202, 220, 235)      # glint colour: pale enough to sit on any desktop
REFLECTION_INK = (70, 86, 100)    # reflection colour: lighter than the legs it mirrors


def is_frame(alpha: np.ndarray, row: int, column: int) -> bool:
    cell = alpha[row * CELL_H:(row + 1) * CELL_H, column * CELL_W:(column + 1) * CELL_W]
    return int((cell > 24).sum()) >= MIN_FRAME_PIXELS


def row_anchor(alpha: np.ndarray, row: int) -> int | None:
    """Horizontal centre of the feet in a row, or None for an empty row."""
    centres = []
    for column in range(COLUMNS):
        if not is_frame(alpha, row, column):
            continue
        cell = alpha[row * CELL_H:(row + 1) * CELL_H, column * CELL_W:(column + 1) * CELL_W]
        ys, xs = np.where(cell > 24)
        bottom = ys.max()
        band = xs[ys >= bottom - 3]
        centres.append((band.min() + band.max()) / 2)
    return round(sorted(centres)[len(centres) // 2]) if centres else None


def reflection(
    cell: Image.Image,
    ground_y: int,
    depth: int = 16,
    skip: int = 8,
    alpha: int = 96,
    blur: float = 0.4,
    breaks: tuple[float, ...] = (4.0, 9.5, 13.0),
    scale: int = 3,
) -> Image.Image:
    """Mirror the shins below the waterline and wobble them row by row.

    The wobble is built at `scale` times the cell size and resampled down, so the
    rows slide by fractions of a pixel. Integer row shifts leave a staircase that
    reads as a cut-out copy of the legs rather than a reflection.
    """
    source = np.asarray(
        cell.crop((0, ground_y - depth - skip, CELL_W, ground_y - skip)),
    )[..., 3].astype(np.float32)
    source = source[::-1]

    upscaled = Image.fromarray(source.clip(0, 255).astype(np.uint8)).resize(
        (CELL_W * scale, depth * scale), Image.LANCZOS,
    )
    big = np.asarray(upscaled).astype(np.float32)
    for y in range(depth * scale):
        fade = (1 - (y / scale) / depth) ** 0.85
        offset = int(round(1.4 * math.sin((y / scale) * 0.85) * scale))
        big[y] = np.roll(big[y], offset) * fade
    for cut in breaks:                          # a ripple passes: the reflection thins
        band = slice(int((cut - 0.35) * scale), int((cut + 0.35) * scale))
        big[band] *= 0.35

    pixels = np.zeros((depth * scale, CELL_W * scale, 4), np.uint8)
    pixels[..., :3] = REFLECTION_INK
    pixels[..., 3] = (big * alpha).clip(0, 255).astype(np.uint8)
    body = Image.fromarray(pixels).resize((CELL_W, depth), Image.LANCZOS)
    if blur > 0:
        body = body.filter(ImageFilter.GaussianBlur(blur))

    layer = Image.new("RGBA", (CELL_W, CELL_H), (0, 0, 0, 0))
    layer.paste(body, (0, ground_y + 1))
    return layer


def glint(draw: ImageDraw.ImageDraw, cx: float, y0: float, half: float,
          alpha: int, amplitude: float, phase: float, taper: float = 1.6) -> None:
    """One hairline highlight that fades out at both ends."""
    previous = None
    steps = 44
    for i in range(-steps, steps + 1):
        t = abs(i) / steps
        x = cx + half * i / steps
        y = y0 + amplitude * math.sin(x * 0.085 + phase)
        if previous is not None:
            value = int(alpha * (1 - t ** taper))
            if value > 3:
                draw.line([previous, (x, y)], fill=WATER_INK + (value,), width=1)
        previous = (x, y)


def surface(cx: float, ground_y: int) -> Image.Image:
    """Four glints of falling length and weight, all centred on the feet."""
    layer = Image.new("RGBA", (CELL_W, CELL_H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    for dy, alpha, half, phase in (
        (-0.2, 96, 30, 0.6),
        (1.6, 78, 42, 1.9),
        (3.4, 58, 50, 3.2),
        (5.6, 40, 36, 4.4),
    ):
        glint(draw, cx, ground_y + dy, half, alpha, 0.8, phase)
    return layer


def paint(atlas_path: Path, ground_y: int, out_path: Path,
          with_reflection: bool = True, with_surface: bool = True) -> None:
    atlas = Image.open(atlas_path).convert("RGBA")
    if atlas.size != (CELL_W * COLUMNS, CELL_H * ROWS):
        raise SystemExit(f"unexpected atlas size {atlas.size}")

    alpha = np.asarray(atlas)[..., 3]

    for row in range(ROWS):
        cx = row_anchor(alpha, row)
        if cx is None:
            print(f"row {row:2d}: empty, skipped")
            continue
        # One anchor per row, not per frame: a few pixels of pose overlap reads as
        # contact, while water that shifts every frame reads as a sliding floor.
        painted = 0
        for column in range(COLUMNS):
            # Rows are padded to eight columns, but short rows keep trailing
            # blanks; water under a blank cell would be a puddle with no bird.
            if not is_frame(alpha, row, column):
                continue
            box = (column * CELL_W, row * CELL_H, (column + 1) * CELL_W, (row + 1) * CELL_H)
            cell = atlas.crop(box)
            if with_reflection:
                cell.alpha_composite(reflection(cell, ground_y))
            if with_surface:
                cell.alpha_composite(surface(cx, ground_y))
            atlas.paste(cell, box[:2])
            painted += 1
        print(f"row {row:2d}: {painted} frames, anchor x={cx}")

    # Lossless, like the atlas build: re-encoding a lossy generation would soften
    # artwork that was authored crisp.
    atlas.save(out_path, format="WEBP", lossless=True, method=6, exact=True)
    print(f"wrote {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--atlas", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=None,
                        help="defaults to overwriting --atlas")
    parser.add_argument("--ground-y", type=int, default=GROUND_Y,
                        help="cell row the feet stand on; keep it above 208-8")
    parser.add_argument("--no-reflection", action="store_true",
                        help="glints only, no mirrored shins")
    parser.add_argument("--no-surface", action="store_true",
                        help="reflection only, no glints")
    args = parser.parse_args()

    if not 0 < args.ground_y < CELL_H:
        raise SystemExit("--ground-y must sit inside the cell")

    paint(
        args.atlas, args.ground_y, args.out or args.atlas,
        with_reflection=not args.no_reflection,
        with_surface=not args.no_surface,
    )


if __name__ == "__main__":
    main()