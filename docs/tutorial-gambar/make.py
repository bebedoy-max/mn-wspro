# Membuat gambar tutorial instalasi dari tangkapan layar asli (Pillow).
# Urutan: python3 rebrand.py sumber <tmp> <ikon.png>  lalu  python3 make.py <tmp> docs/tutorial-gambar
import os, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

SRC, OUT, TOOLS = sys.argv[1], sys.argv[2], os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)
F = lambda size, bold=False: ImageFont.truetype(os.path.join(TOOLS, 'lgc-bold.ttf' if bold else 'lgc.ttf'), size)
BG, CARD, LINE, TEXT, MUTED, GOLD, RED, OK = (10,38,35), (15,53,49), (42,122,112), (232,255,251), (143,201,191), (242,179,61), (255,45,85), (79,224,160)
W = 640  # lebar gambar langkah

# (gambar, judul singkat, keterangan, [(kotak x1,y1,x2,y2, label, warna)])
STEPS = [
 (1, 'Pasang aplikasi', 'Centang "I acknowledge that this app may pose risks", lalu tekan Install.',
   [((28,856,88,914),'1',RED), ((78,1039,508,1104),'2  KETUK',RED)]),
 (2, 'Konfirmasi pasang', 'Tekan Install.', [((320,281,460,344),'KETUK',RED)]),
 (3, 'Buka aplikasi', 'Tunggu sampai "App installed", lalu tekan Open.', [((318,278,458,341),'KETUK',RED)]),
 (4, 'Izinkan notifikasi', 'Tekan Allow agar status blast & tombol STOP muncul di notifikasi.', [((65,1031,520,1101),'KETUK',RED,'right')]),
 (5, 'Login', 'Isi username & kata sandi, lalu tekan Masuk. Belum punya akun? Pilih tab Daftar.',
   [((62,676,524,883),'1  ISI',GOLD), ((68,892,518,948),'2  KETUK',RED,'below')]),
 (6, 'Mulai aktifkan Aksesibilitas', 'Buka menu WhatsApp di bawah. Status masih "Aksesibilitas belum aktif", tekan Aktifkan.',
   [((118,1190,227,1268),'1  KETUK',RED), ((41,665,425,782),'BELUM AKTIF',GOLD), ((437,701,545,744),'2  KETUK',RED,'below')]),
 (7, 'Pilih APRO BC', 'Gulir ke bawah ke "Downloaded services", lalu pilih APRO BC (otomatis kirim).',
   [((30,1101,555,1204),'KETUK',RED)]),
 (8, 'Coba nyalakan', 'Tombol masih abu-abu ("Controlled by restricted setting"). Tekan tombolnya sekali.',
   [((448,196,538,254),'KETUK',RED)]),
 (9, 'Ditolak dulu (normal)', 'Muncul "App was denied access". Ini normal, tekan Close. Lanjut ke langkah 10.',
   [((404,1018,528,1094),'KETUK',RED)]),
 (10, 'Buka Setelan HP', 'Buka aplikasi Setelan (Settings) di HP, lalu pilih Apps.', [((33,101,553,181),'KETUK',RED)]),
 (11, 'Kelola aplikasi', 'Pilih Manage apps.', [((30,111,550,186),'KETUK',RED)]),
 (12, 'Cari aplikasi', 'Ketik "apro" di kolom pencarian, lalu pilih APRO BC. Tidak ketemu? Restart HP lalu coba lagi.',
   [((30,196,555,250),'1  KETIK apro',GOLD), ((35,401,555,491),'2  KETUK',RED)]),
 (13, 'Hapus pembatasan', 'Tekan "Remove restriction?" di bagian atas, lalu tekan Remove.',
   [((30,104,555,191),'1  KETUK',RED), ((300,1052,530,1125),'2  KETUK',RED)]),
 (14, 'Nyalakan lagi', 'Kembali ke Setelan > Aksesibilitas > APRO BC (otomatis kirim), lalu tekan tombolnya lagi. Sekarang sudah bisa ditekan.',
   [((448,138,538,199),'KETUK',RED)]),
 (15, 'Izinkan', 'Tekan OK. Tombol berubah biru = Aksesibilitas aktif.',
   [((300,1057,530,1130),'KETUK',RED), ((452,124,538,184),'AKTIF',OK)]),
 (16, 'Siap blast!', 'Kembali ke aplikasi, menu WhatsApp: status "Aksesibilitas aktif". Pilih WhatsApp / WA Business, lalu tekan START.',
   [((23,396,563,517),'1  PILIH',GOLD), ((41,665,545,752),'AKTIF',OK,'below'), ((236,1040,350,1154),'2  KETUK START',RED)]),
 (17, 'Aplikasi bank menolak dibuka', 'SeaBank, Livin, BCA mobile, dll. memblokir selama Aksesibilitas APRO BC menyala. Ini normal: matikan dulu Aksesibilitasnya. Jangan pilih Uninstall.',
   [((20,1040,565,1120),'BISA JUGA LEWAT SINI',GOLD)]),
 (18, 'Matikan sebelum buka bank', 'Di APRO BC menu WhatsApp, tekan Matikan. Aplikasi bank sekarang bisa dibuka. Centang opsi di bawahnya agar Aksesibilitas mati otomatis setiap blast berhenti.',
   [((441,320,545,364),'1  KETUK',RED,'below'), ((41,443,545,505),'2  OPSIONAL',GOLD,'below')]),
 (19, 'Nyalakan lagi sebelum START', 'Selesai pakai bank? Buka APRO BC > WhatsApp, tekan Aktifkan, nyalakan APRO BC (otomatis kirim), lalu START. Tidak perlu Remove restriction lagi.',
   [((41,665,425,782),'MATI',GOLD), ((437,701,545,744),'KETUK',RED,'below')]),
]
SECTIONS = [('Pasang aplikasi', 1, 4), ('Login & mulai aktifkan', 5, 9), ('Izinkan setelan terbatas', 10, 13), ('Nyalakan Aksesibilitas & START', 14, 16), ('Buka mobile banking', 17, 19)]
TOTAL = len(STEPS)
logo = Image.open(os.path.join(TOOLS, 'logo-wide.png')).convert('RGBA')
fit = lambda h: logo.resize((round(logo.width*h/logo.height), h), Image.LANCZOS)

def wrap(draw, text, font, width):
    words, lines, cur = text.split(), [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if draw.textlength(t, font=font) <= width: cur = t
        else: lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines

def label_box(d, x, y, text, color, font):
    tw = d.textlength(text, font=font)
    pad = 8
    d.rounded_rectangle([x, y, x + tw + pad*2, y + 30], radius=9, fill=color)
    d.text((x + pad, y + 4), text, font=font, fill=(255,255,255) if color != GOLD else (28,22,4))

def step_image(n, title, caption, marks):
    shot = Image.open(os.path.join(SRC, f'{n}.jpg')).convert('RGB')
    scale = (W - 40) / shot.width if shot.width > 560 else 1
    if scale != 1: shot = shot.resize((round(shot.width*scale), round(shot.height*scale)), Image.LANCZOS)
    s = scale
    # tanda di atas tangkapan layar
    over = Image.new('RGBA', shot.size, (0,0,0,0)); od = ImageDraw.Draw(over)
    lf = F(17, True)
    marks = [m if len(m) == 4 else (*m, 'above') for m in marks]
    for (x1,y1,x2,y2), label, color, _pos in marks:
        box = [x1*s-4, y1*s-4, x2*s+4, y2*s+4]
        od.rounded_rectangle(box, radius=12, outline=color + (255,), width=5)
        od.rounded_rectangle([box[0]-3, box[1]-3, box[2]+3, box[3]+3], radius=14, outline=color + (90,), width=3)
    shot = Image.alpha_composite(shot.convert('RGBA'), over)
    sd = ImageDraw.Draw(shot)
    for (x1,y1,x2,y2), label, color, pos in marks:
        tw = sd.textlength(label, font=lf) + 16
        lx = min(max(x1*s - 4, 4), shot.width - tw - 4)
        ly = y1*s - 40 if y1*s - 40 > 4 else y2*s + 8
        if pos == 'below': ly = y2*s + 10
        if pos == 'right': lx, ly = min(x2*s + 12, shot.width - tw - 4), (y1 + y2) / 2 * s - 15
        label_box(sd, lx, ly, label, color, lf)
    # bingkai HP
    frame = Image.new('RGB', (shot.width + 16, shot.height + 16), (13,31,28))
    mask = Image.new('L', shot.size, 0); ImageDraw.Draw(mask).rounded_rectangle([0,0,shot.width-1,shot.height-1], radius=18, fill=255)
    frame.paste(shot.convert('RGB'), (8,8), mask)
    fmask = Image.new('L', frame.size, 0); ImageDraw.Draw(fmask).rounded_rectangle([0,0,frame.width-1,frame.height-1], radius=24, fill=255)
    # kanvas
    head_h = 92
    tmp = ImageDraw.Draw(Image.new('RGB', (10,10)))
    cap_lines = wrap(tmp, caption, F(24), W - 64)
    cap_h = 70 + len(cap_lines) * 32 + 28
    H = head_h + frame.height + 36 + cap_h
    img = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(img)
    # header
    for y in range(head_h):  # gradasi
        t = y / head_h; d.line([(0,y),(W,y)], fill=(round(15+(10-15)*t), round(76+(38-76)*t), round(71+(35-71)*t)))
    lg = fit(64); img.paste(lg, (20,14), lg)
    d.text((20+lg.width+14, 30), 'Panduan Instalasi', font=F(22, True), fill=TEXT)
    pill = f'Langkah {n}/{TOTAL}'
    pw = d.textlength(pill, font=F(20, True)) + 28
    d.rounded_rectangle([W-24-pw, 30, W-24, 64], radius=17, fill=GOLD)
    d.text((W-24-pw+14, 35), pill, font=F(20, True), fill=(28,22,4))
    # tangkapan layar
    fx = (W - frame.width)//2
    img.paste(frame, (fx, head_h + 18), fmask)
    # keterangan
    cy = head_h + frame.height + 36
    d.rounded_rectangle([18, cy, W-18, H-18], radius=18, fill=CARD, outline=LINE, width=2)
    d.ellipse([36, cy+18, 76, cy+58], fill=GOLD); nt = str(n)
    d.text((56 - d.textlength(nt, font=F(22, True))/2, cy+24), nt, font=F(22, True), fill=(28,22,4))
    d.text((90, cy+22), title, font=F(26, True), fill=TEXT)
    for i, line in enumerate(cap_lines): d.text((36, cy+72 + i*32), line, font=F(24), fill=TEXT)
    return img

images = {}
for n, title, cap, marks in STEPS:
    im = step_image(n, title, cap, marks)
    images[n] = im
    im.save(os.path.join(OUT, f'langkah-{n:02d}.jpg'), quality=90)

# poster per bagian (2 kolom)
for si, (name, a, b) in enumerate(SECTIONS, 1):
    items = [images[n] for n in range(a, b+1)]
    cw = 520; cols = 2 if len(items) > 1 else 1
    thumbs = [im.resize((cw, round(im.height*cw/im.width)), Image.LANCZOS) for im in items]
    rows = [thumbs[i:i+cols] for i in range(0, len(thumbs), cols)]
    PW = cols*cw + (cols+1)*24
    head = 150
    PH = head + sum(max(t.height for t in r) + 24 for r in rows) + 70
    p = Image.new('RGB', (PW, PH), BG); d = ImageDraw.Draw(p)
    for y in range(head):
        t = y/head; d.line([(0,y),(PW,y)], fill=(round(15+(10-15)*t), round(76+(38-76)*t), round(71+(35-71)*t)))
    lg = fit(96); p.paste(lg, (24,28), lg); tx = 24+lg.width+20
    d.text((tx,30), f'PANDUAN INSTALASI APRO BC · BAGIAN {si}/{len(SECTIONS)}', font=F(18, True), fill=GOLD)
    d.text((tx,58), name, font=F(40, True), fill=TEXT)
    d.text((tx,108), f'Langkah {a}–{b}', font=F(20), fill=MUTED)
    y = head
    for r in rows:
        x = 24
        for t in r: p.paste(t, (x, y)); x += cw + 24
        y += max(t.height for t in r) + 24
    d.text((24, PH-50), 'Kotak merah = bagian yang ditekan. Tampilan bisa sedikit berbeda tergantung merek HP.', font=F(19), fill=MUTED)
    p.save(os.path.join(OUT, f'poster-{si}-{name.lower().replace(" & ", "-").replace(" ", "-")}.jpg'), quality=88)
print('selesai', len(images), 'langkah')
