#!/usr/bin/env python3
import os
import sys

try:
    from PIL import Image, ImageDraw
except ImportError:
    print('Pillow gerekli: pip install pillow', file=sys.stderr)
    sys.exit(1)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def draw_rook(d, cx, cy, size, color):
    w = max(2, size // 5)
    h = max(3, size // 4)
    d.rectangle([cx - w, cy - h, cx + w, cy + h], fill=color)
    d.rectangle([cx - w // 2, cy - h - size // 6, cx + w // 2, cy - h + 1], fill=color)
    d.rectangle([cx - w - 1, cy - h - size // 8, cx - w + 2, cy - h // 2], fill=color)
    d.rectangle([cx + w - 2, cy - h - size // 8, cx + w + 1, cy - h // 2], fill=color)


def draw_play(d, cx, cy, size, color):
    s = size // 5
    d.polygon([
        (cx - s, cy - s),
        (cx - s, cy + s),
        (cx + s + 2, cy)
    ], fill=color)


def make_icon(px, variant):
    img = Image.new('RGBA', (px, px), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    margin = max(1, px // 12)
    if variant == 'poc':
        top = (99, 102, 241)
        bottom = (79, 70, 229)
    else:
        top = (16, 185, 129)
        bottom = (5, 150, 105)
    for y in range(px):
        t = y / max(px - 1, 1)
        r = int(top[0] + (bottom[0] - top[0]) * t)
        g = int(top[1] + (bottom[1] - top[1]) * t)
        b = int(top[2] + (bottom[2] - top[2]) * t)
        d.line([(0, y), (px, y)], fill=(r, g, b, 255))
    d.rounded_rectangle(
        [margin, margin, px - margin - 1, px - margin - 1],
        radius=max(2, px // 5),
        outline=(255, 255, 255, 40),
        width=max(1, px // 32)
    )
    white = (255, 255, 255, 255)
    cx, cy = px // 2, px // 2 + px // 16
    draw_rook(d, cx, cy, px, white)
    if variant == 'auto':
        draw_play(d, cx + px // 5, cy + px // 8, px, (255, 255, 255, 210))
    return img


def write_set(out_dir, variant):
    os.makedirs(out_dir, exist_ok=True)
    for s in (16, 32, 48, 128):
        path = os.path.join(out_dir, 'icon%d.png' % s)
        make_icon(s, variant).save(path)
        print('wrote', path)


if __name__ == '__main__':
    write_set(os.path.join(ROOT, 'chess-poc-extension', 'icons'), 'poc')
    write_set(os.path.join(ROOT, 'chess-autoplay-extension', 'icons'), 'auto')
