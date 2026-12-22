#!/usr/bin/env python3
"""NH-398 · draws sample-logo.png: company B's sample mark from the journeys page (Q-398.4: the drawn blue 00668D rounded square with the
white M line, design-system/gen.py logo_svg 'M'), 128 x 128, no words. Run once by hand; the PNG is kept with the tests."""
import os
from PIL import Image, ImageDraw

S = 4  # draw at 4x, then shrink, for smooth edges
size = 128
img = Image.new('RGBA', (size * S, size * S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
k = size * S / 32
d.rounded_rectangle([0, 0, size * S - 1, size * S - 1], radius=int(7 * k), fill=(0x00, 0x66, 0x8D, 255))
pts = [(7, 21), (7, 11), (16, 17), (25, 11), (25, 21)]
d.line([(x * k, y * k) for x, y in pts], fill=(255, 255, 255, 255), width=int(3 * k), joint='curve')
for x, y in (pts[0], pts[-1]):
    r = 1.5 * k
    d.ellipse([x * k - r, y * k - r, x * k + r, y * k + r], fill=(255, 255, 255, 255))
img = img.resize((size, size), Image.LANCZOS)
img.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'sample-logo.png'), optimize=True)
