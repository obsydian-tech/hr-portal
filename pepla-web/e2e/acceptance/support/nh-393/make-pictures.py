#!/usr/bin/env python3
"""NH-393 step A: makes the fixture pictures in ./pictures once (they are kept in the lock; the tests never run this).
Run: python3 -I make-pictures.py <folder>   (needs Pillow). Every picture is made up; none is a real company's logo.
Each file and why it exists is listed in pictures/README.md."""
import io, struct, sys, zlib
from pathlib import Path
from PIL import Image, ImageDraw
from PIL.PngImagePlugin import PngInfo

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)

def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)

SIG = b'\x89PNG\r\n\x1a\n'

def ihdr(w, h, depth=8, colour=6, interlace=0):
    return chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, depth, colour, 0, 0, interlace))

def save(name, data: bytes):
    (out / name).write_bytes(data)
    print(f'{name}: {len(data)} bytes')

# 1. A wide logo with transparency, 600 x 100, carrying text, time and Exif chunks that must never be copied.
img = Image.new('RGBA', (600, 100), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((20, 10, 580, 90), radius=30, fill=(0, 102, 141, 255))
d.ellipse((40, 25, 90, 75), fill=(242, 183, 5, 255))
info = PngInfo()
info.add_text('Comment', 'NH393-METADATA-SECRET')
info.add_itxt('Author', 'NH393-ITXT-SECRET')
buf = io.BytesIO(); img.save(buf, 'PNG', pnginfo=info)
raw = buf.getvalue()
# add a tIME chunk and an eXIf chunk after IHDR
pos = 8 + 25
raw = raw[:pos] + chunk(b'tIME', struct.pack('>HBBBBB', 2026, 12, 15, 8, 0, 0)) + chunk(b'eXIf', b'MM\x00*NH393-EXIF-SECRET') + raw[pos:]
save('wide-600x100.png', raw)

# 2. A square photo-like JPG, 1,200 x 1,200, with an Exif block holding a made-up maker name.
sq = Image.new('RGB', (1200, 1200), (255, 255, 255))
d = ImageDraw.Draw(sq)
for i in range(0, 1200, 40):
    d.rectangle((i, 0, i + 20, 1200), fill=(14, 124, 112))
d.ellipse((300, 300, 900, 900), fill=(176, 18, 63))
exif = Image.Exif(); exif[0x010F] = 'NH393-EXIF-MAKER'; exif[0x0112] = 6
buf = io.BytesIO(); sq.save(buf, 'JPEG', quality=80, exif=exif.tobytes())
jpg = buf.getvalue()
save('square-1200.jpg', jpg)
# 2b. The same JPG cut in half.
save('square-1200-half.jpg', jpg[: len(jpg) // 2])

# 3. A real interlaced (Adam7) PNG, 300 x 100, RGBA.
il = Image.new('RGBA', (300, 100), (0, 0, 0, 0))
d = ImageDraw.Draw(il)
d.rectangle((10, 10, 290, 90), fill=(27, 22, 64, 255))
buf = io.BytesIO(); il.save(buf, 'PNG', interlace=1)  # Pillow ignores interlace on save, so it is written by hand below
def adam7(img):
    w, h = img.size; px = img.tobytes()
    raw = b''
    for x0, y0, dx, dy in [(0,0,8,8),(4,0,8,8),(0,4,4,8),(2,0,4,4),(0,2,2,4),(1,0,2,2),(0,1,1,2)]:
        for y in range(y0, h, dy):
            row = b''.join(px[(y * w + x) * 4:(y * w + x) * 4 + 4] for x in range(x0, w, dx))
            if row: raw += b'\x00' + row
    return raw
save('interlaced-300x100.png', SIG + ihdr(300, 100, 8, 6, 1) + chunk(b'IDAT', zlib.compress(adam7(il), 9)) + chunk(b'IEND', b''))

# 4. The interlaced bomb: a 100 x 100 header, interlace 1, and one IDAT that unpacks to about 600 MB of zeros.
co = zlib.compressobj(9)
parts = []
block = bytes(16 * 1024 * 1024)
for _ in range(36):
    parts.append(co.compress(block))
parts.append(co.flush())
bomb = b''.join(parts)
save('bomb-interlaced-100x100.png', SIG + ihdr(100, 100, 8, 6, 1) + chunk(b'IDAT', bomb) + chunk(b'IEND', b''))

# 5. 4,000 x 4,000 (16,000,000 pixels, the most allowed), 8-bit RGB, made to compress under 1 MB.
big = Image.new('RGB', (4000, 4000), (0, 102, 141))
d = ImageDraw.Draw(big)
d.rectangle((500, 1500, 3500, 2500), fill=(255, 255, 255))
buf = io.BytesIO(); big.save(buf, 'PNG', optimize=False, compress_level=9)
save('big-4000x4000.png', buf.getvalue())

# 6. Headers that are too large in pixels, with a tiny IDAT (never decoded).
tiny = chunk(b'IDAT', zlib.compress(b'\x00' * 8)) + chunk(b'IEND', b'')
save('header-5000x100.png', SIG + ihdr(5000, 100, 8, 6, 0) + tiny)
save('header-4000x4001.png', SIG + ihdr(4000, 4001, 8, 6, 0) + tiny)
save('header-20000x20000.png', SIG + ihdr(20000, 20000, 8, 6, 0) + tiny)
# 6b. A JPEG whose first frame header (SOF0) says 5,000 x 5,000, after a DHT segment.
dht = b'\xff\xc4' + struct.pack('>H', 2 + 17 + 1) + b'\x00' + bytes([1] + [0] * 15) + b'\x00'
sof = b'\xff\xc0' + struct.pack('>HBHHB', 2 + 6 + 3 * 3, 8, 5000, 5000, 3) + b'\x01\x11\x00\x02\x11\x00\x03\x11\x00'
save('header-5000x5000.jpg', b'\xff\xd8' + dht + sof + b'\xff\xd9')

# 7. A small PNG with a broken CRC on its IDAT (the chunks still walk and unpack).
sm = Image.new('RGBA', (120, 40), (0, 102, 141, 255))
buf = io.BytesIO(); sm.save(buf, 'PNG')
good = buf.getvalue()
save('small-120x40.png', good)
i = good.index(b'IDAT'); ln = struct.unpack('>I', good[i - 4:i])[0]; c = i + 4 + ln
broken = good[:c] + bytes([good[c] ^ 0xff]) + good[c + 1:]
save('broken-crc.png', broken)

# 8. Files that are not PNG or JPG, under names that say they are.
save('svg-named.png', b'<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>')
save('pdf-named.jpg', b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
save('html-named.jpg', b'<!doctype html><html><body><img src=x onerror=alert(1)></body></html>')
g = Image.new('P', (10, 10)); buf = io.BytesIO(); g.save(buf, 'GIF'); save('picture.gif', buf.getvalue())

# 9. A long thin banner, 1,200 x 60, transparent corners: here the width, not the height, decides the size in both boxes.
bn = Image.new('RGBA', (1200, 60), (0, 0, 0, 0))
d = ImageDraw.Draw(bn)
d.rounded_rectangle((10, 5, 1190, 55), radius=20, fill=(27, 22, 64, 255))
buf = io.BytesIO(); bn.save(buf, 'PNG')
save('banner-1200x60.png', buf.getvalue())
