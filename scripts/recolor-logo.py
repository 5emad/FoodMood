"""Create the navy web logo from the supplied green master image."""

from pathlib import Path
from PIL import Image
import colorsys

ROOT = Path(__file__).resolve().parents[1]
source = Image.open(ROOT / "docs" / "image.png").convert("RGBA")
pixels = source.load()

for y in range(source.height):
    for x in range(source.width):
        r, g, b, a = pixels[x, y]
        _, saturation, value = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        if saturation < 0.08 or value > 0.97 or g <= r:
            continue
        # Retain the source shading while matching the app's navy and blue palette.
        depth = min(1.0, max(0.0, (value - 0.10) / 0.68))
        start = (9, 29, 75)
        end = (0, 155, 232)
        pixels[x, y] = tuple(round(start[i] + (end[i] - start[i]) * depth) for i in range(3)) + (a,)

target = ROOT / "backend" / "public" / "img" / "logo.png"
source.save(target, optimize=True)
print(target)
