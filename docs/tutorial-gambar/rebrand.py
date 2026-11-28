# Mengganti nama & ikon lama ("Manual WS Pro") di tangkapan layar sumber menjadi APRO BC.
# python3 rebrand.py <folder-sumber-asli> <folder-keluaran> <ikon.png>
import os, sys
from PIL import Image, ImageDraw, ImageFont

SRC, OUT, ICON = sys.argv[1:4]
os.makedirs(OUT, exist_ok=True)
FONT = {'r': '/usr/share/fonts/opentype/inter/Inter-Regular.otf', 'm': '/usr/share/fonts/opentype/inter/Inter-Medium.otf'}
icon = Image.open(ICON).convert('RGBA')
OLD, OLDA = 'Manual WS Pro', 'Manual WS Pro (otomatis kirim)'
NEW, NEWA = 'APRO BC', 'APRO BC (otomatis kirim)'

# (gambar, [(jenis, kotak perkiraan, teks lama, teks baru, font)])
OPS = {
  4: [('text', (60, 935, 520, 972), 'Allow ' + OLD + ' to send you', 'Allow ' + NEW + ' to send you', 'r')],
  1: [('icon', (30, 150, 170, 265)), ('text', (180, 180, 420, 225), OLD, NEW, 'r')],
  2: [('icon', (45, 135, 120, 210)), ('text', (125, 160, 330, 200), OLD, NEW, 'r')],
  3: [('icon', (45, 140, 115, 205)), ('text', (125, 155, 320, 195), OLD, NEW, 'r')],
  7: [('icon', (48, 1112, 120, 1192)), ('text', (135, 1115, 345, 1150), OLD, NEW, 'r')],
  8: [('text', (110, 88, 510, 132), OLDA, NEWA, 'm'), ('text', (45, 190, 440, 232), OLDA, NEWA, 'r')],
  9: [('text', (110, 25, 510, 65), OLDA, NEWA, 'm'), ('text', (45, 118, 440, 158), OLDA, NEWA, 'r')],
  12: [('text', (85, 205, 150, 245), 'ws', 'apro', 'r'), ('icon', (50, 418, 118, 488)), ('text', (135, 408, 330, 452), OLD, NEW, 'r')],
  13: [('icon', (50, 212, 118, 282)), ('text', (135, 215, 330, 250), OLD, NEW, 'r'),
       ('text', (135, 262, 300, 292), 'Version 1.3.0', 'Version 1.5.1', 'r')],
  14: [('text', (110, 25, 510, 65), OLDA, NEWA, 'm'), ('text', (45, 128, 440, 168), OLDA, NEWA, 'r')],
  15: [('text', (110, 25, 510, 65), OLDA, NEWA, 'm'), ('text', (45, 128, 440, 168), OLDA, NEWA, 'r'),
       ('text', (60, 540, 530, 576), 'Use ' + OLDA, 'Use ' + NEWA, 'r'),
       ('text', (60, 604, 530, 642), OLDA + ' needs', NEWA + ' needs', 'r')],
}

def dist(a, b): return sum(abs(x - y) for x, y in zip(a, b))

def analyse(im, box):
    x1, y1, x2, y2 = box
    border = [im.getpixel((x, y1)) for x in range(x1, x2)] + [im.getpixel((x, y2 - 1)) for x in range(x1, x2)]
    bg = tuple(sorted(c[i] for c in border)[len(border) // 2] for i in range(3))
    px = [(x, y, im.getpixel((x, y))) for y in range(y1, y2) for x in range(x1, x2)]
    th = max(dist(p[2], bg) for p in px) * 0.35  # ambang menyesuaikan kontras (teks abu-abu / layar redup)
    ink = [p for p in px if dist(p[2], bg) > th]
    xs, ys = [p[0] for p in ink], [p[1] for p in ink]
    strong = sorted(ink, key=lambda p: -dist(p[2], bg))[:max(1, len(ink) // 5)]
    color = tuple(sum(p[2][i] for p in strong) // len(strong) for i in range(3))
    return bg, (min(xs), min(ys), max(xs) + 1, max(ys) + 1), color

def fit(old, h, face):
    for s in range(8, 80):
        b = ImageFont.truetype(FONT[face], s).getbbox(old)
        if b[3] - b[1] >= h: return ImageFont.truetype(FONT[face], s)
    return ImageFont.truetype(FONT[face], 80)

for n in sorted(int(f[:-4]) for f in os.listdir(SRC) if f.endswith('.jpg')):
    im = Image.open(os.path.join(SRC, f'{n}.jpg')).convert('RGB')
    d = ImageDraw.Draw(im)
    for op in OPS.get(n, []):
        bg, (a, b, c, e), color = analyse(im, op[1])
        d.rectangle([a - 2, b - 2, c + 2, e + 2], fill=bg)
        if op[0] == 'icon':
            s = max(c - a, e - b)
            ic = icon.resize((s, s), Image.LANCZOS)
            m = Image.new('L', (s, s), 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, s - 1, s - 1], radius=round(s * 0.24), fill=255)
            im.paste(ic.convert('RGB'), (a, b), Image.composite(ic.getchannel('A'), m, m))
        else:
            _, old, new, face = op[1:]
            font = fit(old, e - b, face)
            fb = font.getbbox(old)
            d.text((a - fb[0], b - fb[1]), new, font=font, fill=color)
    im.save(os.path.join(OUT, f'{n}.jpg'), quality=95)
print('selesai')
