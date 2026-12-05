#!/usr/bin/env python3
"""Build a builtin pet from a single painted character image.

The app samples an 11-row atlas (see src/features/pets/petAnimation.ts). Authors only
draw nine rows; scripts/assemble-generated-pet-atlas.py derives the mirrored run row
and the reused review row. This script owns those nine authoring rows: it animates one
character procedurally, so every frame stays on-model by construction.

Usage:
  python3 scripts/build-builtin-pet-from-character.py \
    --source /path/to/character.png \
    --id van-gogh-sunflower \
    --portrait agent-mascot-sunflower.png

Outputs (both committed):
  src/assets/pets/<id>/spritesheet.webp
  src/assets/agent-mascots/<portrait>
"""

from __future__ import annotations

import argparse
import math
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

COLUMNS = 8
CELL_WIDTH = 192
CELL_HEIGHT = 208
# Baseline shared with the hand-drawn pets: feet sit ~13px above the cell bottom.
BASELINE_Y = 195

# Frames per authoring row, in source-row order:
# idle, run, wave, jump, fail, wait, work, look-up, look-down.
SOURCE_ROW_FRAMES = (6, 8, 4, 5, 8, 6, 6, 8, 8)

REPO_ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class PetProfile:
    """Per-character tuning. Only these numbers separate one pet from another."""

    # Visible height of the character inside a 208px cell.
    body_height: int = 148
    # Highest point of the jump, in px above the baseline.
    jump_lift: float = 16.0
    # Widest tilt used by the locomotion poses, in degrees.
    max_tilt: float = 12.0


class CharacterBuilder:
    def __init__(self, character: Image.Image, profile: PetProfile) -> None:
        self.character = character
        self.profile = profile

    def render(
        self,
        *,
        angle: float = 0.0,
        scale: tuple[float, float] = (1.0, 1.0),
        offset: tuple[float, float] = (0.0, 0.0),
        saturation: float = 1.0,
        brightness: float = 1.0,
    ) -> Image.Image:
        """Draw one 192x208 cell with the character rotated around its base."""
        source = self.character
        sprite = source.resize(
            (max(1, round(source.width * scale[0])), max(1, round(source.height * scale[1]))),
            Image.Resampling.LANCZOS,
        )
        if angle:
            sprite = sprite.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
        sprite = self._grade(sprite, saturation, brightness)

        # Keep extreme poses inside the cell instead of letting them clip.
        max_width = CELL_WIDTH - 6
        max_height = BASELINE_Y - 4
        if sprite.width > max_width or sprite.height > max_height:
            ratio = min(max_width / sprite.width, max_height / sprite.height)
            sprite = sprite.resize(
                (max(1, round(sprite.width * ratio)), max(1, round(sprite.height * ratio))),
                Image.Resampling.LANCZOS,
            )

        cell = Image.new("RGBA", (CELL_WIDTH, CELL_HEIGHT), (0, 0, 0, 0))
        cell.alpha_composite(
            sprite,
            (
                round((CELL_WIDTH - sprite.width) / 2 + offset[0]),
                round(BASELINE_Y - sprite.height + offset[1]),
            ),
        )
        return cell

    @staticmethod
    def _grade(frame: Image.Image, saturation: float, brightness: float) -> Image.Image:
        """Grade without touching alpha; used by the failed state."""
        if saturation == 1.0 and brightness == 1.0:
            return frame
        arr = np.asarray(frame).astype(np.float32)
        rgb, alpha = arr[..., :3], arr[..., 3:]
        luma = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)[..., None]
        rgb = (luma + (rgb - luma) * saturation) * brightness
        out = np.concatenate([np.clip(rgb, 0, 255), alpha], axis=2)
        return Image.fromarray(out.astype(np.uint8), "RGBA")

    def pose(self, row: int, column: int, count: int) -> Image.Image:
        """Pose for one authoring cell. `phase` walks 0..1 across the row."""
        phase = column / count
        wave = math.sin(phase * math.tau)
        tilt = self.profile.max_tilt

        if row == 0:  # idle: slow sway with a breathing squash
            return self.render(
                angle=0.25 * tilt * wave,
                scale=(1.0, 1.0 + 0.012 * math.cos(phase * math.tau)),
                offset=(0.0, 1.5 * math.cos(phase * math.tau)),
            )
        if row == 1:  # run: forward lean plus a short hop
            hop = abs(math.sin(phase * math.tau))
            return self.render(
                angle=tilt * 0.75 + tilt * 0.25 * wave,
                scale=(1.02, 1.0),
                offset=(0.0, -5.0 * hop),
            )
        if row == 2:  # wave: side to side
            return self.render(
                angle=tilt * 0.75 * wave,
                scale=(1.0 + 0.02 * abs(wave), 1.0 - 0.02 * abs(wave)),
                offset=(3.0 * wave, 0.0),
            )
        if row == 3:  # jump: squash, launch, stretch, land
            lift = self.profile.jump_lift
            heights = (-0.55 * lift, -1.0 * lift, -0.8 * lift, -0.3 * lift, 0.0)
            squash = (0.93, 1.05, 1.02, 1.0, 0.95)
            return self.render(
                angle=2.0 * wave,
                scale=(2.0 - squash[column], squash[column]),
                offset=(0.0, heights[column]),
            )
        if row == 4:  # fail: droop, drained colour
            return self.render(
                angle=-tilt + 2.0 * wave,
                scale=(1.0, 0.97),
                offset=(0.0, 6.0 + 1.5 * abs(wave)),
                saturation=0.55,
                brightness=0.86,
            )
        if row == 5:  # wait: patient pulse
            return self.render(
                angle=1.5 * wave,
                scale=(1.0 + 0.035 * wave, 1.0 + 0.02 * wave),
            )
        if row == 6:  # work: leaning in, quick small nods
            return self.render(
                angle=tilt * 0.9 + 2.5 * math.sin(phase * math.tau * 2),
                offset=(0.0, -2.0 * abs(wave)),
            )
        if row == 7:  # look up: gaze sweeps across, body tips back a touch
            return self.render(
                angle=-0.25 * tilt,
                offset=((column - (count - 1) / 2) * 4.5, -2.0),
            )
        if row == 8:  # look down: gaze sweeps the other way
            return self.render(
                angle=0.2 * tilt,
                offset=(((count - 1) / 2 - column) * 4.5, 3.0),
            )
        raise ValueError(f"unexpected source row {row}")

    def source_sheet(self) -> Image.Image:
        sheet = Image.new(
            "RGBA",
            (COLUMNS * CELL_WIDTH, len(SOURCE_ROW_FRAMES) * CELL_HEIGHT),
            (0, 0, 0, 0),
        )
        for row, count in enumerate(SOURCE_ROW_FRAMES):
            for column in range(count):
                sheet.alpha_composite(
                    self.pose(row, column, count),
                    (column * CELL_WIDTH, row * CELL_HEIGHT),
                )
        return sheet


def load_character(source: Path, body_height: int) -> Image.Image:
    """Crop the painted character to its silhouette and scale it to body_height."""
    image = Image.open(source).convert("RGBA")
    alpha = np.asarray(image)[..., 3]
    ys, xs = np.where(alpha > 16)
    if len(xs) == 0:
        raise SystemExit("source image has no visible pixels")
    character = image.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    width = max(1, round(character.width * body_height / character.height))
    return character.resize((width, body_height), Image.Resampling.LANCZOS)


def build_portrait(character: Image.Image, size: int = 160) -> Image.Image:
    """Square transparent portrait used by the settings list."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    scale = min((size - 12) / character.width, (size - 12) / character.height)
    sprite = character.resize(
        (max(1, round(character.width * scale)), max(1, round(character.height * scale))),
        Image.Resampling.LANCZOS,
    )
    canvas.alpha_composite(sprite, ((size - sprite.width) // 2, (size - sprite.height) // 2))
    return canvas


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path, help="painted character PNG with alpha")
    parser.add_argument("--id", required=True, help="pet id, also the assets/pets/<id> folder")
    parser.add_argument("--portrait", required=True, help="file name under src/assets/agent-mascots")
    parser.add_argument("--body-height", type=int, default=148)
    parser.add_argument("--jump-lift", type=float, default=16.0)
    parser.add_argument("--max-tilt", type=float, default=12.0)
    args = parser.parse_args()

    profile = PetProfile(
        body_height=args.body_height,
        jump_lift=args.jump_lift,
        max_tilt=args.max_tilt,
    )
    character = load_character(args.source, profile.body_height)
    atlas_path = REPO_ROOT / f"src/assets/pets/{args.id}/spritesheet.webp"
    portrait_path = REPO_ROOT / f"src/assets/agent-mascots/{args.portrait}"

    with tempfile.TemporaryDirectory() as tmp:
        sheet_path = Path(tmp) / "source-sheet.png"
        CharacterBuilder(character, profile).source_sheet().save(sheet_path)
        atlas_path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [
                sys.executable,
                str(REPO_ROOT / "scripts/assemble-generated-pet-atlas.py"),
                "--input",
                str(sheet_path),
                "--output",
                str(atlas_path),
                "--source-rows",
                "9",
                "--gutter",
                "2",
                "--recenter-x",
            ],
            check=True,
        )

    portrait_path.parent.mkdir(parents=True, exist_ok=True)
    build_portrait(character).save(portrait_path, "PNG", optimize=True)
    print(f"atlas   -> {atlas_path.relative_to(REPO_ROOT)}")
    print(f"portrait-> {portrait_path.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
