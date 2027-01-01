"""NH-468: made once, by hand, to write pictures.br next to this file (python3, Pillow 13, numpy, brotli). Every picture is drawn here; nobody's photo, no real place."""
import io, json, struct, sys
import brotli
import numpy as np
from PIL import Image


def picture(w, h):
    """Four corners in four colours that run into each other, a dark ring left of the middle and a white bar at the top right: no turn or mirror of it looks like another."""
    y, x = np.mgrid[0:h, 0:w].astype('float32')
    u, v = x / max(1, w - 1), y / max(1, h - 1)
    corners = np.array([[200, 40, 40], [40, 170, 60], [40, 70, 200], [220, 190, 50]], dtype='float32')
    a = sum(c * k[..., None] for c, k in zip(corners, ((1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v)))
    r = np.hypot((u - .3) * w, (v - .5) * h) / min(w, h)
    a[(r > .12) & (r < .2)] = (25, 25, 30)
    a[(u > .6) & (u < .9) & (v > .08) & (v < .2)] = (250, 250, 250)
    return Image.fromarray(a.round().astype('uint8'))


def jpg(im, **how):
    f = io.BytesIO(); im.save(f, 'JPEG', **{'quality': 88, **how}); return f.getvalue()


out = {}
p = picture(480, 320)
out['plain'] = jpg(p, subsampling=2)
out['half'] = jpg(p, subsampling=1)
out['progressive'] = jpg(p, subsampling=2, progressive=True)
out['full-progressive'] = jpg(p, subsampling=0, progressive=True)
out['restarts'] = jpg(p, subsampling=2, restart_marker_blocks=4)
out['grey'] = jpg(p.convert('L'))
out['grey-progressive'] = jpg(p.convert('L'), progressive=True)
out['print'] = jpg(p.convert('CMYK'), quality=92)
out['small'] = jpg(picture(64, 48), quality=80)
out['odd'] = jpg(picture(333, 251), subsampling=2)
out['long'] = jpg(picture(16000, 20), subsampling=0)
out['16m-full'] = jpg(picture(4000, 4000), quality=70, subsampling=0)
out['16m-full-progressive'] = jpg(picture(4000, 4000), quality=70, subsampling=0, progressive=True)
out['16m-black-progressive'] = jpg(Image.new('L', (4000, 4000)), progressive=True)
for kind in ('WEBP', 'GIF'):
    f = io.BytesIO(); p.save(f, kind); out[kind.lower()] = f.getvalue()
listed = json.dumps([[n, len(b)] for n, b in out.items()]).encode()
packed = brotli.compress(struct.pack('<I', len(listed)) + listed + b''.join(out.values()), quality=11, lgwin=24)
open(sys.argv[1] if len(sys.argv) > 1 else 'pictures.br', 'wb').write(packed)
print({n: len(b) for n, b in out.items()}, 'packed', len(packed))
