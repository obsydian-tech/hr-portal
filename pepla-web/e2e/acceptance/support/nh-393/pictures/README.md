# NH-393 step A fixture pictures

Made once by `../make-pictures.py` (Pillow, plus hand-written PNG chunks). Every picture is made up; none is a real company's logo.
The tests read these files as they are and never run the script. Sizes are in bytes.

| File | Bytes | What it is | Used by |
|---|---|---|---|
| `wide-600x100.png` | 1,140 | 600 x 100 RGBA, transparent corners; carries `tEXt`, `iTXt`, `tIME` and `eXIf` chunks holding `NH393-` markers that must never reach a saved logo | AC-A1, A2 (declared image/jpeg), A4, A5, A6, A7, A9, A10 |
| `square-1200.jpg` | 123,483 | 1,200 x 1,200 JPG with an Exif block (maker `NH393-EXIF-MAKER`, orientation 6) | AC-A1, A2 (jpeg-js limits), A7 |
| `square-1200-half.jpg` | 61,741 | the same JPG cut in half | AC-A2 (W-393.8) |
| `interlaced-300x100.png` | 489 | a real Adam7 interlaced 300 x 100 RGBA PNG | AC-A2 (accepted, cap equals the Adam7 size) |
| `bomb-interlaced-100x100.png` | 587,106 | 100 x 100 header, interlace 1, one IDAT that unpacks to about 600 MB | AC-A2 (refused, capped, pngjs never called) |
| `big-4000x4000.png` | 56,452 | 4,000 x 4,000 RGBA that compresses under 1 MB (16,000,000 pixels) | AC-A2 (accepted inside 20 s) |
| `header-5000x100.png`, `header-4000x4001.png`, `header-20000x20000.png` | 68 each | IHDR only, with those sizes | AC-A2 (W-393.7 before any unpacking) |
| `header-5000x5000.jpg` | 45 | a JPG start with a SOF0 saying 5,000 x 5,000 | AC-A2 (W-393.7 before decoding) |
| `banner-1200x60.png` | 673 | 1,200 x 60 RGBA, transparent corners: the width decides the size in both boxes (324 x 16, 436 x 22) | AC-A1 (shape, box size) |
| `small-120x40.png` | 180 | a small valid PNG, smaller than both boxes (never blown up); also the base the tests pad at run time to 1,048,576 and 1,048,577 bytes (private chunk `nhPd`) | AC-A1, A2, A4, A6, A12, A13 |
| `broken-crc.png` | 180 | `small-120x40.png` with one CRC byte changed | AC-A2 (W-393.8) |
| `svg-named.png` | 115 | an SVG file | AC-A2, A7 (W-393.6b) |
| `pdf-named.jpg` | 45 | a PDF start | AC-A2 (W-393.6b) |
| `html-named.jpg` | 69 | an HTML page | AC-A2 (W-393.6b) |
| `picture.gif` | 51 | a GIF | AC-A2 (W-393.6b) |
