"""build_banners.py
Builds the Gameography banner images the page loads from the full-size originals.

    python tools/build_banners.py

Reads every entry in Javascript/gameography_art.js. For an entry whose image is
images/gameography/banners/<name>.webp, the original is images/gameography/banners/source/<name>.<jpg|png|webp>.

A row only ever shows a thin band of its art, so each banner is cropped to the part of the original
that can ever be visible (found by running the same layout as Javascript/gameography.js over every
row height and art length the page can produce), scaled to the largest it is drawn at 2x, and saved as WebP.

It then:
  - writes each crop back into gameography_art.js as `crop: [left, top, right, bottom]` (fractions of the
    original), which gameography.js uses to place the cropped image, and
  - writes images/gameography/banners/source/CROPS.md, a reference of the area cropped from each original.

Needs Pillow (pip install pillow).
"""
import math
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ART_JS = ROOT / 'Javascript' / 'gameography_art.js'
BANNERS = ROOT / 'images' / 'gameography' / 'banners'
SOURCE = BANNERS / 'source'
CROPS_MD = SOURCE / 'CROPS.md'

# Must match MAX_ART_LENGTH and FADE_LENGTH in Javascript/gameography.js
MAX_LEN, FADE = 170, 36
# Row heights the art can appear in (CSS px): rows are one line, ~46px; the range allows for other fonts and
# font sizes. (When a long title would wrap, the studio/year wraps first and the art is hidden.)
ROW_HEIGHTS = range(36, 65, 2)
# Art lengths (CSS px): style.css reserves 180px after the year on every row, so the art is always the full
# MAX_LEN when it shows (below 900px wide it is hidden). A little slack in case that padding changes.
ART_LENGTHS = range(MAX_LEN - 20, MAX_LEN + 1)
MARGIN = 0.02      # extra kept around the visible area, as a fraction of the original
DPR = 2            # sharp on 2x screens
QUALITY = 82
SOURCE_EXTS = ('.jpg', '.jpeg', '.png', '.webp')

ENTRY = re.compile(r"\{\s*image:\s*'(?P<image>[^']+)'\s*,\s*focus:\s*\[(?P<focus>[^\]]+)\]"
                   r"(?:\s*,\s*aspect:\s*(?P<aspect>[\d./]+))?(?:\s*,\s*crop:\s*\[[^\]]*\])?\s*\}")
TITLE = re.compile(r"'((?:[^'\\]|\\.)+)'\s*:\s*$")


def layout(focus, aspect, length, height):
    """Mirror of layoutRow() in gameography.js, with the row's right end at x = 0.
    Returns (iw, ih, visible rect as fractions of the image) or None when nothing is drawn."""
    f0, f1, f2, f3 = focus
    start, end = -length, 0.0
    core_l, core_r = start + FADE * 0.5, end - 4
    cw = core_r - core_l
    fw, fh = max(0.01, f2 - f0), max(0.01, f3 - f1)
    iw = min((cw * 0.8) / fw, (height * 0.94 * aspect) / fh)
    iw = max(iw, height * aspect)
    ih = iw / aspect
    ix = (core_l + core_r) / 2 - ((f0 + f2) / 2) * iw
    iy = height / 2 - ((f1 + f3) / 2) * ih
    iy = min(0, max(height - ih, iy))
    if ix + iw < end:
        ix = end - iw
    left, right = max(start, ix), min(end, ix + iw)
    if right - left < 40:
        return None
    return iw, ih, ((left - ix) / iw, -iy / ih, (right - ix) / iw, (height - iy) / ih)


def plan(focus, aspect):
    """Crop rect (fractions of the original) and the largest drawn image width in CSS px."""
    l = t = 1.0
    r = b = 0.0
    max_iw = 0.0
    for height in ROW_HEIGHTS:
        for length in ART_LENGTHS:
            res = layout(focus, aspect, length, height)
            if not res:
                continue
            iw, _, (vl, vt, vr, vb) = res
            l, t, r, b = min(l, vl), min(t, vt), max(r, vr), max(b, vb)
            max_iw = max(max_iw, iw)
    crop = (max(0.0, l - MARGIN), max(0.0, t - MARGIN), min(1.0, r + MARGIN), min(1.0, b + MARGIN))
    return tuple(round(v, 3) for v in crop), max_iw


def find_entries(text):
    """(title, match) for each entry, the title being the key on the same line."""
    out = []
    for m in ENTRY.finditer(text):
        line_start = text.rfind('\n', 0, m.start()) + 1
        tm = TITLE.search(text[line_start:m.start()])
        out.append((tm.group(1) if tm else Path(m.group('image')).stem, m))
    return out


def fmt(values):
    return '[' + ', '.join(f'{v:.3f}'.rstrip('0').rstrip('.') if v not in (0, 1) else str(int(v)) for v in values) + ']'


def main():
    text = ART_JS.read_text(encoding='utf-8')
    entries = find_entries(text)
    if not entries:
        sys.exit('No entries found in ' + str(ART_JS))

    rows, replacements, failed = [], [], False
    for title, m in entries:
        image = m.group('image')
        out = ROOT / image
        name = out.stem
        src = next((SOURCE / (name + ext) for ext in SOURCE_EXTS if (SOURCE / (name + ext)).exists()), None)
        if src is None:
            print(f'MISSING source for {image} (looked in {SOURCE.relative_to(ROOT)})')
            failed = True
            continue

        focus = tuple(float(v) for v in m.group('focus').split(','))
        aspect = eval(m.group('aspect'), {}) if m.group('aspect') else 16 / 9  # e.g. "2" or "16/9"
        crop, max_iw = plan(focus, aspect)

        img = Image.open(src).convert('RGB')
        sw, sh = img.size
        box = (round(crop[0] * sw), round(crop[1] * sh), round(crop[2] * sw), round(crop[3] * sh))
        scale = min(1.0, max_iw * DPR / sw)
        size = (max(1, math.ceil((box[2] - box[0]) * scale)), max(1, math.ceil((box[3] - box[1]) * scale)))
        banner = img.crop(box)
        if scale < 1:
            banner = banner.resize(size, Image.LANCZOS)
        out.parent.mkdir(parents=True, exist_ok=True)
        banner.save(out, 'WEBP', quality=QUALITY, method=6)

        print(f'{out.relative_to(ROOT)}: crop {fmt(crop)} of {sw}x{sh} -> {banner.width}x{banner.height}, '
              f'{src.stat().st_size // 1024} KB -> {out.stat().st_size // 1024} KB')
        rows.append((title, src.name, (sw, sh), crop, box, banner.size, out.stat().st_size))

        new_entry = f"{{ image: '{image}', focus: {fmt(focus)}"
        if m.group('aspect'):
            new_entry += f", aspect: {m.group('aspect')}"
        new_entry += f", crop: {fmt(crop)} }}"
        replacements.append((m.start(), m.end(), new_entry))

    # Write crops back into gameography_art.js (from the end so offsets stay valid)
    for start, end, new_entry in reversed(replacements):
        text = text[:start] + new_entry + text[end:]
    ART_JS.write_text(text, encoding='utf-8')

    lines = [
        '# Gameography banner crops',
        '',
        'Generated by `tools/build_banners.py`; do not edit by hand. Each banner on the Gameography page is the',
        'part of its original in this folder that a row can ever show. Crops in fractions are',
        '`[left, top, right, bottom]` as fractions of the original (0 = left/top edge, 1 = right/bottom edge).',
        '',
        '| Title | Original | Crop (fractions) | Crop (px) | Banner | Size |',
        '|---|---|---|---|---|---|',
    ]
    for title, src_name, (sw, sh), crop, box, (bw, bh), size in rows:
        lines.append(f'| {title} | `{src_name}` ({sw}x{sh}) | `{fmt(crop)}` | '
                     f'{box[0]},{box[1]} to {box[2]},{box[3]} | {bw}x{bh} | {size // 1024} KB |')
    lines.append('')
    CROPS_MD.write_text('\n'.join(lines), encoding='utf-8')
    print(f'Wrote {CROPS_MD.relative_to(ROOT)} and crops in {ART_JS.relative_to(ROOT)}')

    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
