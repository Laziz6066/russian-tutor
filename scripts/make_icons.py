"""Draws the app icons into site/icons/ (run from anywhere: python scripts/make_icons.py).

Design: cobalt square, a saffron metro "roundel" ring, and a saffron Cyrillic
"Я" in the middle. If no installed font has the letter, the script draws a
metro-station mark (ring + bar) instead; it never needs the network.

Files (all PNG, full-bleed, no transparency):
  icon-192.png            192x192   manifest, purpose "any"
  icon-512.png            512x512   manifest, purpose "any"
  icon-maskable-512.png   512x512   manifest, purpose "maskable" (everything
                                    inside the central 80 %, the safe zone)
  apple-touch-icon.png    180x180   iPhone home screen (iOS rounds the corners
                                    itself and ignores manifest icons)

Pillow is the only dependency. The PNGs are committed; rerun after a design change.
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

COBALT = "#1d3f8f"
SAFFRON = "#f4b324"

LETTER = "\u042f"  # Cyrillic capital YA
MISSING_GLYPH = "\ue000"  # private-use code point: a font draws its "missing" box for it

# Drawn at 4x and shrunk with a smooth filter, so the edges are anti-aliased.
SUPERSAMPLE = 4
MASTER = 512

# Radius of the ring and size of the letter, as a share of the canvas.
# Maskable icons get cropped to a circle or rounded square by the system, so
# their ring and letter stay inside the central 80 % (radius 0.4).
LAYOUT = {
    "any": {"ring_radius": 0.40, "ring_width": 0.04, "letter_height": 0.40},
    "maskable": {"ring_radius": 0.34, "ring_width": 0.035, "letter_height": 0.34},
}

FONT_CANDIDATES = [
    "C:/Windows/Fonts/arialbd.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
    "C:/Windows/Fonts/calibrib.ttf",
    "C:/Windows/Fonts/tahomabd.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
]

ROOT = Path(__file__).resolve().parent.parent
ICON_DIR = ROOT / "site" / "icons"


def has_cyrillic_ya(font: ImageFont.FreeTypeFont) -> bool:
    """True when the font draws a real "Я" (not an empty or "missing glyph" box)."""
    letter = font.getmask(LETTER)
    if letter.getbbox() is None:
        return False
    missing = font.getmask(MISSING_GLYPH)
    return letter.size != missing.size or bytes(letter) != bytes(missing)


def find_font_path() -> str | None:
    """First installed candidate font that has Cyrillic "Я", or None."""
    for candidate in FONT_CANDIDATES:
        if not Path(candidate).is_file():
            continue
        try:
            font = ImageFont.truetype(candidate, 100)
        except OSError:
            continue
        if has_cyrillic_ya(font):
            return candidate
    return None


def fit_letter_font(font_path: str, target_height: float) -> ImageFont.FreeTypeFont:
    """A font size at which the ink of "Я" is `target_height` pixels tall."""
    probe = ImageFont.truetype(font_path, 100)
    left, top, right, bottom = probe.getbbox(LETTER)
    size = round(100 * target_height / (bottom - top))
    return ImageFont.truetype(font_path, size)


def draw_ring(draw: ImageDraw.ImageDraw, center: float, radius: float, width: float, color: str) -> None:
    box = (center - radius, center - radius, center + radius, center + radius)
    draw.ellipse(box, outline=color, width=round(width))


def draw_letter(draw: ImageDraw.ImageDraw, center: float, font: ImageFont.FreeTypeFont, color: str) -> None:
    """Centers the ink of "Я" (not its line box) on `center`."""
    left, top, right, bottom = draw.textbbox((0, 0), LETTER, font=font)
    x = center - (left + right) / 2
    y = center - (top + bottom) / 2
    draw.text((x, y), LETTER, font=font, fill=color)


def draw_metro_mark(draw: ImageDraw.ImageDraw, center: float, radius: float, color: str) -> None:
    """Fallback without a font: a metro line (bar) through a station (disc with a dot)."""
    bar_height = radius * 0.32
    draw.rounded_rectangle(
        (center - radius * 1.5, center - bar_height / 2, center + radius * 1.5, center + bar_height / 2),
        radius=bar_height / 2,
        fill=color,
    )
    disc = radius * 0.8
    draw.ellipse((center - disc, center - disc, center + disc, center + disc), fill=color)
    dot = disc * 0.5
    draw.ellipse((center - dot, center - dot, center + dot, center + dot), fill=COBALT)


def render_master(purpose: str, font_path: str | None) -> Image.Image:
    """The 512 px artwork for "any" or "maskable"."""
    layout = LAYOUT[purpose]
    side = MASTER * SUPERSAMPLE
    center = side / 2
    image = Image.new("RGB", (side, side), COBALT)
    draw = ImageDraw.Draw(image)
    ring_radius = side * layout["ring_radius"]
    draw_ring(draw, center, ring_radius, side * layout["ring_width"], SAFFRON)
    if font_path is None:
        draw_metro_mark(draw, center, ring_radius * 0.5, SAFFRON)
    else:
        font = fit_letter_font(font_path, side * layout["letter_height"])
        draw_letter(draw, center, font, SAFFRON)
    return image.resize((MASTER, MASTER), Image.LANCZOS)


def save(image: Image.Image, name: str, size: int) -> Path:
    path = ICON_DIR / name
    resized = image if size == image.width else image.resize((size, size), Image.LANCZOS)
    resized.save(path, format="PNG", optimize=True)
    return path


def main(argv: list[str]) -> None:
    font_path = None if "--metro-mark" in argv else find_font_path()
    print("letter font:", font_path or "none (drawing the metro-station mark)")
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    any_master = render_master("any", font_path)
    maskable_master = render_master("maskable", font_path)
    written = [
        save(any_master, "icon-512.png", 512),
        save(any_master, "icon-192.png", 192),
        save(any_master, "apple-touch-icon.png", 180),
        save(maskable_master, "icon-maskable-512.png", 512),
    ]
    for path in written:
        with Image.open(path) as check:
            print(f"{path.relative_to(ROOT).as_posix()}: {check.width}x{check.height} {check.mode} {path.stat().st_size} bytes")


if __name__ == "__main__":
    main(sys.argv[1:])
