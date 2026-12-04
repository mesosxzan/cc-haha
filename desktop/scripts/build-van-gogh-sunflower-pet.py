#!/usr/bin/env python3
"""Build the Van Gogh sunflower-bouquet pet: 9-row source sheet -> app mascot + 160px portrait.

The app samples an 11-row atlas (see petAnimation.ts). Authors only draw nine rows;
scripts/assemble-generated-pet-atlas.py derives the mirrored run row and the reused
review row. This script owns the nine authoring rows: it takes one painted
character and animates it procedurally, so every frame stays on-model.

Usage:
  python3 scripts/build-van-gogh-sunflower-pet.py \
    --source /path/to/van-gogh-sunflower-source.png

Outputs (both committed):
  src/assets/pets/van-gogh-sunflower/spritesheet.webp
  src/assets/agent-mascots/agent-mascot-sunflower.png
"""

from __future__ import annotations

import argparse
import math
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

COLUMNS = 8
CELL_WIDTH = 192
CELL_HEIGHT = 208
# Baseline of the existing builtin pets: feet sit ~13px above the cell bottom.
BASELINE_Y = 195
# Slightly under the 152px of the hand-drawn pets, so extreme tilts still fit the cell.
BODY_HEIGHT = 148

# Frames per authoring row, in source-row order (idle, run, wave, jump, fail, wait, work, look-up, look-down).
SOURCE_ROW_FRAMES = (6, 8, 4, 5, 8, 6, 6, 8, 8)

REPO_ROOT = Path(__file__).resolve().parents[1]
ATLAS_PATH = REPO_ROOT / "src/assets/pets/van-gogh-sunflower/spritesheet.webp"
PORTRAIT_PATH = REPO_ROOT / "src/assets/agent-mascots/agent-mascot-sunflower.png"


def load_character(source: Path) -> Image.Image:
    """Crop the painted character to its silhouette and scale it to BODY_HEIGHT."""
    image = Image.open(source).convert("RGBA")
    alpha = np.asarray(image)[..., 3]
    ys, xs = np.where(alpha > 16)
    if len(xs) == 0:
        raise SystemExit("source image has no visible pixels")
    character = image.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    width = max(1, round(character.width * BODY_HEIGHT / character.height))
    return character.resize((width, BODY_HEIGHT), Image.Resampling.LANCZOS)


def tint(frame: Image.Image, saturation: float, brightness: float) -> Image.Image:
    """Grade the paint without touching alpha; used by the failed state."""
    if saturation == 1.0 and brightness == 1.0:
        return frame
    arr = np.asarray(frame).astype(np.float32)
    rgb, alpha = arr[..., :3], arr[..., 3:]
    luma = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32, )[..., None]
    rgb = (luma + (rgb - luma) * saturation) * brightness
    out = np.concatenate([np.clip(rgb, 0, 255), alpha], axis=2)
    return Image.fromarray(out.astype(np.uint8), "RGBA")


def render_frame(
    character: Image.Image,
    *,
    angle: float = 0.0,
    scale: tuple[float, float] = (1.0, 1.0),
    offset: tuple[float, float] = (0.0, 0.0),
    saturation: float = 1.0,
    brightness: float = 1.0,
) -> Image.Image:
    """Draw one 192x208 cell with the character rotated around its pot base."""
    sprite = character.resize(
        (max(1, round(character.width * scale[0])), max(1, round(character.height * scale[1]))),
        Image.Resampling.LANCZOS,
    )
    if angle:
        sprite = sprite.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    sprite = tint(sprite, saturation, brightness)

    # Keep the tilted silhouette inside the cell; only extreme poses get clamped.
    max_width = CELL_WIDTH - 6
    max_height = BASELINE_Y - 4
    if sprite.width > max_width or sprite.height > max_height:
        ratio = min(max_width / sprite.width, max_height / sprite.height)
        sprite = sprite.resize(
            (max(1, round(sprite.width * ratio)), max(1, round(sprite.height * ratio))),
            Image.Resampling.LANCZOS,
        )

    cell = Image.new("RGBA", (CELL_WIDTH, CELL_HEIGHT), (0, 0, 0, 0))
    left = round((CELL_WIDTH - sprite.width) / 2 + offset[0])
    top = round(BASELINE_Y - sprite.height + offset[1])
    cell.alpha_composite(sprite, (left, top))
    return cell


def author_pose(character: Image.Image, row: int, column: int, count: int) -> Image.Image:
    """Pose for one authoring cell. `phase` walks 0..1 across the row."""
    phase = column / count
    wave = math.sin(phase * math.tau)

    if row == 0:  # idle: slow sway with a breathing squash
        return render_frame(
            character,
            angle=3.0 * wave,
            scale=(1.0, 1.0 + 0.012 * math.cos(phase * math.tau)),
            offset=(0.0, 1.5 * math.cos(phase * math.tau)),
        )
    if row == 1:  # run: forward lean plus a short hop
        hop = abs(math.sin(phase * math.tau))
        return render_frame(
            character,
            angle=9.0 + 3.0 * wave,
            scale=(1.02, 1.0),
            offset=(0.0, -5.0 * hop),
        )
    if row == 2:  # wave: side to side, leaf arms swinging
        return render_frame(
            character,
            angle=9.0 * wave,
            scale=(1.0 + 0.02 * abs(wave), 1.0 - 0.02 * abs(wave)),
            offset=(3.0 * wave, 0.0),
        )
    if row == 3:  # jump: squash, launch, stretch, land
        lift = (-9.0, -16.0, -13.0, -5.0, 0.0)[column]
        squash = (0.93, 1.05, 1.02, 1.0, 0.95)[column]
        return render_frame(
            character,
            angle=2.0 * wave,
            scale=(2.0 - squash, squash),
            offset=(0.0, lift),
        )
    if row == 4:  # fail: droop, drained colour
        return render_frame(
            character,
            angle=-12.0 + 2.0 * wave,
            scale=(1.0, 0.97),
            offset=(0.0, 6.0 + 1.5 * abs(wave)),
            saturation=0.55,
            brightness=0.86,
        )
    if row == 5:  # wait: patient pulse
        return render_frame(
            character,
            angle=1.5 * wave,
            scale=(1.0 + 0.035 * wave, 1.0 + 0.02 * wave),
        )
    if row == 6:  # work: leaning in, quick small nods
        return render_frame(
            character,
            angle=11.0 + 2.5 * math.sin(phase * math.tau * 2),
            offset=(0.0, -2.0 * abs(wave)),
        )
    if row == 7:  # look up: gaze sweeps across, body tips back a touch
        return render_frame(
            character,
            angle=-3.0,
            offset=((column - (count - 1) / 2) * 4.5, -2.0),
        )
    if row == 8:  # look down: gaze sweeps the other way
        return render_frame(
            character,
            angle=2.5,
            offset=(((count - 1) / 2 - column) * 4.5, 3.0),
        )
    raise ValueError(f"unexpected source row {row}")


def build_source_sheet(character: Image.Image) -> Image.Image:
    sheet = Image.new(
        "RGBA",
        (COLUMNS * CELL_WIDTH, len(SOURCE_ROW_FRAMES) * CELL_HEIGHT),
        (0, 0, 0, 0),
    )
    for row, count in enumerate(SOURCE_ROW_FRAMES):
        for column in range(count):
            cell = author_pose(character, row, column, count)
            sheet.alpha_composite(cell, (column * CELL_WIDTH, row * CELL_HEIGHT))
    return sheet


def build_portrait(character: Image.Image) -> Image.Image:
    """160x160 transparent portrait used by the settings list."""
    canvas = Image.new("RGBA", (160, 160), (0, 0, 0, 0))
    scale = min(148 / character.width, 148 / character.height)
    sprite = character.resize(
        (max(1, round(character.width * scale)), max(1, round(character.height * scale))),
        Image.Resampling.LANCZOS,
    )
    canvas.alpha_composite(sprite, ((160 - sprite.width) // 2, (160 - sprite.height) // 2))
    return canvas


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path, help="painted character PNG with alpha")
    args = parser.parse_args()

    character = load_character(args.source)
    sheet = build_source_sheet(character)

    with tempfile.TemporaryDirectory() as tmp:
        sheet_path = Path(tmp) / "source-sheet.png"
        sheet.save(sheet_path)
        ATLAS_PATH.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [
                sys.executable,
                str(REPO_ROOT / "scripts/assemble-generated-pet-atlas.py"),
                "--input",
                str(sheet_path),
                "--output",
                str(ATLAS_PATH),
                "--source-rows",
                "9",
                "--gutter",
                "2",
                "--recenter-x",
            ],
            check=True,
        )

    PORTRAIT_PATH.parent.mkdir(parents=True, exist_ok=True)
    build_portrait(character).save(PORTRAIT_PATH, "PNG", optimize=True)
    print(f"atlas   -> {ATLAS_PATH.relative_to(REPO_ROOT)}")
    print(f"portrait-> {PORTRAIT_PATH.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
