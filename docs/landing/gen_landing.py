"""Membuat 5 variasi landing page APRO BC dalam 5 bahasa.
Keluaran: <OUT>/v1..v5.<lang>.html (id, en, zh, hi, ur) dan v1..v5.html (= bahasa Indonesia, untuk pratinjau admin).
Teks diambil dari docs/i18n/landing.<lang>.json.
Jalankan dari folder repo: python3 docs/landing/gen_landing.py server/public/landing
"""
import json, os, sys

OUT = sys.argv[1]
I18N = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'i18n')
LANGS = ['en', 'id', 'zh', 'hi', 'ur']
FLAG = {'en': 'EN', 'id': 'ID', 'zh': '中', 'hi': 'हि', 'ur': 'اُ'}
FONT_LINK = {
    'hi': 'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;700&display=swap',
    'ur': 'https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;700&display=swap',
}
LANG_CSS = {
    'zh': 'body{font-family:LGC,"PingFang SC","Noto Sans SC","Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif}',
    'hi': 'body{font-family:LGC,"Noto Sans Devanagari",system-ui,sans-serif}',
    'ur': 'body{font-family:LGC,"Noto Nastaliq Urdu","Noto Naskh Arabic",serif;line-height:2}h1,h2,h3{line-height:1.7!important}.btn span{line-height:1.8}.steps p,.feat p{line-height:2}',
}
ICON = {
    'download': '<path d="M12 3v12m0 0-5-5m5 5 5-5M5 21h14"/>',
    'book': '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
    'phone': '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    'coins': '<circle cx="9" cy="9" r="6"/><path d="M15.5 9.5A6 6 0 1 1 9.5 15.5"/>',
    'wallet': '<path d="M3 7a2 2 0 0 1 2-2h13v4"/><path d="M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2Z"/><circle cx="16" cy="14.5" r="1.2"/>',
    'gauge': '<path d="M12 14 16 9"/><path d="M3.5 18a9 9 0 1 1 17 0"/>',
    'layers': '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
    'users': '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    'shield': '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/>',
    'send': '<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4 18-7Z"/>',
    'check': '<path d="m5 12 5 5 9-10"/>',
    'chat': '<path d="M4 5h16v11H8l-4 4V5Z"/>',
}
ic = lambda n, c='ic': f'<svg class="{c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{ICON[n]}</svg>'

NAMES = {c: json.load(open(os.path.join(I18N, f'landing.{c}.json'), encoding='utf-8'))['lang_name'] for c in LANGS}
GLOBE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>'
LANG_SWITCH_CSS = ('''.lang{position:fixed;top:14px;inset-inline-end:14px;z-index:60;font:600 14px/1.2 LGC,system-ui,sans-serif}
.lang summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:6px;padding:8px 12px;border-radius:999px;background:rgba(5,16,15,.62);color:#fff;border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(10px)}
.lang summary::-webkit-details-marker{display:none}.lang summary b{font-weight:700}
.lang nav{position:absolute;top:calc(100% + 6px);inset-inline-end:0;min-width:180px;padding:6px;border-radius:14px;background:#0b1f1d;border:1px solid rgba(255,255,255,.15);box-shadow:0 18px 40px -12px rgba(0,0,0,.6)}
.lang nav a{display:flex;justify-content:space-between;gap:10px;padding:9px 12px;border-radius:10px;color:#e8fffb}.lang nav a:hover{background:rgba(255,255,255,.08)}
.lang nav a.on{background:rgba(79,224,192,.16);color:#4fe0c0}.lang nav a small{opacity:.6}''')

def lang_switch(code):
    items = ''.join(f'<a href="/?lang={c}" hreflang="{c}" lang="{c}"{" class=on" if c == code else ""}>{NAMES[c]}<small>{FLAG[c]}</small></a>' for c in LANGS)
    return f'<details class="lang"><summary>{GLOBE}<b>{NAMES[code]}</b></summary><nav>{items}</nav></details>'

def build(L, code):
    STEPS = L['steps']
    FEAT_META = [('phone', ''), ('coins', ''), ('wallet', ''), ('gauge', ''), ('layers', ''), ('users', 'referral'), ('shield', ''), ('send', '')]
    FEATS = [(i, t, d, c) for (i, c), (t, d) in zip(FEAT_META, L['feats'])]
    q = f'?lang={code}'

    def steps_html(cls='steps'):
        return f'<ol class="{cls}">' + ''.join(f'<li><span class="n">{i}</span><div><b>{t}</b><p>{d}</p></div></li>' for i, (t, d) in enumerate(STEPS, 1)) + '</ol>'

    def feats_html(cls='feats'):
        return f'<div class="{cls}">' + ''.join(
            f'<article class="feat"{f" data-if={chr(34)}{c}{chr(34)}" if c else ""}><span class="fi">{ic(i)}</span><h3>{t}</h3><p>{d}</p></article>'
            for i, t, d, c in FEATS) + '</div>'

    def ctas(extra=''):
        return f'''<div class="ctas {extra}">
          <a class="btn primary" href="/apk">{ic('download')}<span>{L['cta_apk']}<small data-k="apk" dir="auto">{L['cta_apk_small']}</small></span></a>
          <a class="btn ghost" href="/panduan{q}">{ic('book')}<span>{L['cta_guide']}<small>{L['cta_guide_small']}</small></span></a>
          <a class="btn ghost" href="/panduan-restriction{q}">{ic('shield')}<span>{L['cta_rr']}<small>{L['cta_rr_small']}</small></span></a>
        </div>'''

    FOOT = f'''<footer class="foot"><img src="/assets/logo-wide.png" alt="APRO BC"><p>© <span data-year>2026</span> APRO BC · {L['foot_text']}</p>
      <a class="tg" data-tg href="#">{ic('chat')}<span>{L['foot_help']} <b data-k="tg">Telegram</b></span></a></footer>'''

    BASE_CSS = '''@font-face{font-family:LGC;src:url(/assets/LouisGeorgeCafe.ttf) format("truetype");font-weight:100 600;font-display:swap}
    @font-face{font-family:LGC;src:url(/assets/LouisGeorgeCafe-Bold.ttf) format("truetype");font-weight:700 900;font-display:swap}
    *{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}body{margin:0;font:16px/1.55 LGC,system-ui,sans-serif;overflow-x:hidden}
    a{color:inherit;text-decoration:none}img{max-width:100%}.ic{width:22px;height:22px;flex:0 0 auto}
    .wrap{max-width:1120px;margin:0 auto;padding:0 20px}
    .btn{display:inline-flex;align-items:center;gap:12px;padding:14px 22px;border-radius:16px;font-weight:700;transition:transform .15s,box-shadow .15s}
    .btn span{display:flex;flex-direction:column;line-height:1.2;text-align:start}.btn small{font-weight:500;font-size:12px;opacity:.75}
    .btn:hover{transform:translateY(-2px)}.ctas{display:flex;flex-wrap:wrap;gap:12px}
    .steps{list-style:none;margin:0;padding:0;display:grid;gap:14px}.steps li{display:flex;gap:14px;align-items:flex-start}
    .steps .n{flex:0 0 auto;display:grid;place-items:center;width:36px;height:36px;border-radius:12px;font-weight:800}
    .steps li>div>b{display:block;font-size:17px}.steps p{margin:2px 0 0;font-size:14.5px}
    .feats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}.feat h3{margin:12px 0 6px;font-size:17px}.feat p{margin:0;font-size:14px}
    .fi{display:inline-grid;place-items:center;width:46px;height:46px;border-radius:14px}.fi .ic{width:24px;height:24px}
    .foot{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center;padding:40px 20px 50px}.foot img{height:46px}.foot p{margin:0;font-size:13px;opacity:.7}
    .tg{display:inline-flex;align-items:center;gap:8px;font-size:14px;padding:8px 14px;border-radius:999px}
    h2.sec{font-size:clamp(26px,4vw,38px);margin:0 0 8px;line-height:1.15}.lead{margin:0 0 26px;opacity:.8}
    @media(max-width:900px){.feats{grid-template-columns:repeat(2,minmax(0,1fr))}}
    @media(max-width:560px){.feats{grid-template-columns:1fr}.btn{flex:1 1 100%;justify-content:center}}
    '''

    def page(title_suffix, css, body):
        return f'''<!doctype html>
    <html lang="{code}" dir="{'rtl' if code == 'ur' else 'ltr'}" data-ver="{L['version']}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>{L['meta_title']}</title>
    <meta name="description" content="{L['meta_desc']}">
    {''.join(f'<link rel="alternate" hreflang="{c}" href="/?lang={c}">' for c in LANGS)}
    {f'<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="{FONT_LINK[code]}">' if code in FONT_LINK else ''}
    <meta name="theme-color" content="#0a2623"><link rel="icon" href="/assets/logo.png">
    <style>{BASE_CSS}{css}{LANG_CSS.get(code, '')}{LANG_SWITCH_CSS}</style></head>
    <body class="{title_suffix}">{lang_switch(code)}{body}
    <script src="/landing/landing.js" defer></script></body></html>'''

    HERO_TEXT = L['hero_text']

    # ---------- 1. Teal Glass (sesuai aplikasi) ----------
    v1_css = '''body{background:#0a2623;color:#e8fffb}
    body::before{content:"";position:fixed;inset:0;z-index:-1;background:radial-gradient(60% 50% at 10% 0%,#13615a 0%,transparent 60%),radial-gradient(50% 40% at 95% 20%,rgba(242,179,61,.18),transparent 60%),#0a2623}
    .top{display:flex;justify-content:center;padding:26px 20px 0}.top img{height:64px}
    .hero{text-align:center;padding:40px 0 60px}.hero h1{font-size:clamp(34px,6vw,60px);line-height:1.08;margin:0 auto 16px;max-width:780px}
    .hero h1 em{font-style:normal;color:#f2b33d}.hero p{max-width:620px;margin:0 auto 28px;color:#a9d8cf;font-size:18px}.ctas{justify-content:center}
    .btn.primary{background:#f2b33d;color:#1c1604;box-shadow:0 14px 30px -12px rgba(242,179,61,.7)}.btn.ghost{background:rgba(255,255,255,.06);border:1px solid #2a7a70;color:#e8fffb}
    .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;max-width:760px;margin:38px auto 0}
    .stat{padding:16px;border-radius:18px;background:rgba(15,53,49,.7);border:1px solid #1d5a53;backdrop-filter:blur(10px)}.stat b{display:block;font-size:24px;color:#f2b33d}.stat span{font-size:13px;color:#8fc9bf}
    .glass{background:rgba(15,53,49,.72);border:1px solid #1d5a53;border-radius:24px;backdrop-filter:blur(14px)}
    .block{padding:34px;margin-bottom:24px}.two{display:grid;grid-template-columns:1fr 1fr;gap:24px}
    .steps .n{background:#f2b33d;color:#1c1604}.steps p{color:#a9d8cf}
    .feat{padding:22px;border-radius:20px;background:rgba(15,53,49,.72);border:1px solid #1d5a53}.fi{background:rgba(242,179,61,.14);color:#f2b33d}.feat p{color:#a9d8cf}
    .feat b{color:#f2b33d}.tg{background:rgba(42,171,238,.16);color:#7fd0ff}
    @media(max-width:860px){.two{grid-template-columns:1fr}.stats{grid-template-columns:1fr}.block{padding:24px}}'''
    v1 = page('v1', v1_css, f'''
    <header class="top"><img src="/assets/logo-wide.png" alt="APRO BC"></header>
    <section class="wrap hero"><h1>{L['v1_h1']}</h1><p>{HERO_TEXT}</p>{ctas()}
      <div class="stats"><div class="stat"><b data-k="reward">Rp1.100</b><span>{L['v1_stat1']}</span></div>
      <div class="stat"><b data-k="min_withdraw">Rp20.000</b><span>{L['v1_stat2']}</span></div><div class="stat"><b>24/7</b><span>{L['v1_stat3']}</span></div></div></section>
    <section class="wrap"><div class="two">
      <div class="glass block"><h2 class="sec">{L['guide_h']}</h2><p class="lead">{L['v1_guide_lead']}</p>{steps_html()}</div>
      <div class="glass block"><h2 class="sec">{L['v1_start_h']}</h2><p class="lead">{L['v1_start_lead']}</p>
        <a class="btn ghost" href="/panduan{q}" style="width:100%">{ic('book')}<span>{L['v1_dl_guide']}<small>{L['v1_dl_guide_small']}</small></span></a>
        <a class="btn ghost" href="/panduan-restriction{q}" style="width:100%;margin-top:10px">{ic('shield')}<span>{L['v1_dl_rr']}<small>{L['v1_dl_rr_small']}</small></span></a>
        <ul class="checks">{''.join(f'<li>{ic("check")} {x}</li>' for x in L['v1_checks'])}</ul></div>
    </div>
    <h2 class="sec" style="text-align:center;margin-top:30px">{L['v1_why_h']}</h2><p class="lead" style="text-align:center">{L['v1_why_lead']}</p>
    {feats_html()}</section>{FOOT}
    <style>.checks{{list-style:none;padding:0;margin:22px 0 0;display:grid;gap:10px;color:#a9d8cf}}.checks li{{display:flex;gap:10px;align-items:center}}.checks .ic{{color:#4fe0a0}}</style>''')

    # ---------- 2. Neon Gold (hitam + emas) ----------
    v2_css = '''body{background:#060606;color:#f5f0e6}
    .nav{display:flex;align-items:center;justify-content:space-between;padding:20px 0}.nav img{height:52px}.nav a.small{font-size:14px;color:#f2b33d;border:1px solid #3a2f12;padding:8px 14px;border-radius:999px}
    .hero{display:grid;grid-template-columns:1.2fr .8fr;gap:40px;align-items:center;padding:50px 0 70px}
    .hero h1{font-size:clamp(40px,7vw,78px);line-height:.98;margin:0 0 18px;letter-spacing:-.02em}
    .hero h1 span{background:linear-gradient(90deg,#ffd76a,#f2a91e,#ff7a3d);-webkit-background-clip:text;background-clip:text;color:transparent}
    .hero p{color:#bdb6a6;font-size:18px;max-width:560px;margin:0 0 28px}
    .btn.primary{background:linear-gradient(135deg,#ffd76a,#f2a91e);color:#1a1200;box-shadow:0 0 0 1px #ffd76a,0 18px 40px -14px rgba(242,169,30,.8)}
    .btn.ghost{border:1px solid #3a2f12;color:#ffd76a}
    .coin{aspect-ratio:1;border-radius:50%;display:grid;place-items:center;text-align:center;background:radial-gradient(circle at 35% 30%,#ffe9a8,#f2a91e 55%,#8a5a00);color:#1a1200;box-shadow:0 0 80px rgba(242,169,30,.45),inset 0 -12px 30px rgba(0,0,0,.25);max-width:340px;margin:auto}
    .coin b{display:block;font-size:clamp(40px,6vw,64px);line-height:1}.coin span{font-weight:700;letter-spacing:.2em;font-size:13px}
    .band{border-top:1px solid #1d1a12;border-bottom:1px solid #1d1a12;padding:60px 0}
    .steps{grid-template-columns:repeat(3,minmax(0,1fr));gap:22px}.steps li{flex-direction:column;padding:22px;border:1px solid #2a2414;border-radius:20px;background:#0d0c09}
    .steps .n{background:#f2b33d;color:#1a1200;border-radius:50%}.steps p{color:#a8a191}
    .feats{margin-top:10px}.feat{padding:24px;border-radius:20px;background:#0d0c09;border:1px solid #2a2414}.fi{background:#1d1709;color:#ffd76a;border:1px solid #3a2f12}.feat p{color:#a8a191}.feat b{color:#ffd76a}
    .sec{text-align:start}.tg{border:1px solid #3a2f12;color:#ffd76a}
    @media(max-width:860px){.hero{grid-template-columns:1fr}.coin{max-width:240px}.steps{grid-template-columns:1fr}}'''
    v2 = page('v2', v2_css, f'''
    <div class="wrap"><nav class="nav"><img src="/assets/logo-wide.png" alt="APRO BC"><a class="small" href="/panduan{q}">{L['v2_nav_pdf']}</a></nav>
    <section class="hero"><div><h1>{L['v2_h1']}</h1><p>{HERO_TEXT}</p>{ctas()}</div>
      <div class="coin"><div><span>{L['v2_coin_top']}</span><b data-k="reward">Rp1.100</b><span>{L['v2_coin_bottom']}</span></div></div></section></div>
    <section class="band"><div class="wrap"><h2 class="sec">{L['guide_h']}</h2><p class="lead">{L['v2_guide_lead']}</p>{steps_html()}</div></section>
    <section class="wrap" style="padding:60px 20px"><h2 class="sec">{L['v2_feat_h']}</h2><p class="lead">{L['v2_feat_lead']}</p>{feats_html()}
      <div style="margin-top:40px">{ctas()}</div></section>{FOOT}''')

    # ---------- 3. Clean Light (minimal terang) ----------
    v3_css = '''body{background:#f6faf9;color:#0d2b28}
    .nav{display:flex;align-items:center;justify-content:space-between;padding:18px 0}.nav img{height:48px}.nav .links{display:flex;gap:22px;font-size:15px;color:#3d615c}
    .hero{text-align:center;padding:50px 0 40px}.badge{display:inline-block;padding:6px 14px;border-radius:999px;background:#e2f3ef;color:#0f6b60;font-weight:700;font-size:13px;margin-bottom:18px}
    .hero h1{font-size:clamp(34px,5.5vw,56px);line-height:1.1;margin:0 auto 16px;max-width:760px;letter-spacing:-.01em}.hero p{max-width:600px;margin:0 auto 28px;color:#4d6b67;font-size:18px}.ctas{justify-content:center}
    .btn.primary{background:#0f6b60;color:#fff;box-shadow:0 12px 26px -12px rgba(15,107,96,.7)}.btn.ghost{background:#fff;border:1px solid #cfe3df;color:#0d2b28}
    .shot{max-width:900px;margin:44px auto 0;border-radius:24px;background:linear-gradient(135deg,#0f4c47,#0a2623);padding:26px;display:grid;grid-template-columns:repeat(3,1fr);gap:14px;box-shadow:0 30px 60px -30px rgba(10,38,35,.6)}
    .shot div{background:rgba(255,255,255,.08);border-radius:16px;padding:16px;color:#e8fffb;text-align:left}.shot b{display:block;font-size:22px;color:#f2b33d}.shot span{font-size:13px;color:#a9d8cf}
    section.s{padding:70px 0}.sec{text-align:center}.lead{text-align:center;color:#4d6b67}
    .timeline{max-width:760px;margin:0 auto}.timeline .steps li{background:#fff;border:1px solid #e1eeeb;border-radius:18px;padding:18px}
    .steps .n{background:#e2f3ef;color:#0f6b60}.steps p{color:#4d6b67}
    .feat{padding:24px;border-radius:20px;background:#fff;border:1px solid #e1eeeb}.fi{background:#e2f3ef;color:#0f6b60}.feat p{color:#4d6b67}.feat b{color:#0f6b60}
    .cta-box{text-align:center;background:#0f6b60;color:#fff;border-radius:28px;padding:44px 24px}.cta-box .lead{color:#cfeee8}.cta-box .btn.primary{background:#f2b33d;color:#1c1604}.cta-box .btn.ghost{background:transparent;border-color:rgba(255,255,255,.4);color:#fff}
    .foot{color:#4d6b67}.tg{background:#e2f3ef;color:#0f6b60}
    @media(max-width:700px){.nav .links{display:none}.shot{grid-template-columns:1fr}}'''
    v3 = page('v3', v3_css, f'''
    <div class="wrap"><nav class="nav"><img src="/assets/logo-wide.png" alt="APRO BC"><div class="links"><a href="#panduan">{L['v3_nav_guide']}</a><a href="#kelebihan">{L['feat_h']}</a><a href="/panduan{q}">{L['v3_nav_pdf']}</a></div></nav>
    <section class="hero"><span class="badge">{L['v3_badge']}</span><h1>{L['v3_h1']}</h1><p>{HERO_TEXT}</p>{ctas()}
      <div class="shot"><div><b data-k="reward">Rp1.100</b><span>{L['v3_shot1']}</span></div><div><b data-k="min_withdraw">Rp20.000</b><span>{L['v3_shot2']}</span></div><div><b>{L['v3_shot3b']}</b><span>{L['v3_shot3']}</span></div></div></section></div>
    <section class="s" id="panduan"><div class="wrap"><h2 class="sec">{L['guide_h']}</h2><p class="lead">{L['v3_guide_lead']}</p><div class="timeline">{steps_html()}</div></div></section>
    <section class="s" id="kelebihan" style="padding-top:0"><div class="wrap"><h2 class="sec">{L['feat_h']}</h2><p class="lead">{L['v3_feat_lead']}</p>{feats_html()}</div></section>
    <section class="wrap" style="padding-bottom:30px"><div class="cta-box"><h2 class="sec">{L['v3_cta_h']}</h2><p class="lead">{L['v3_cta_lead']}</p>{ctas()}</div></section>{FOOT}''')

    # ---------- 4. Phone Mockup (split + mockup aplikasi) ----------
    v4_css = '''body{background:linear-gradient(160deg,#071d1b 0%,#0a2623 45%,#14123a 100%);color:#eafcf8;min-height:100vh}
    .nav{display:flex;align-items:center;justify-content:space-between;padding:22px 0}.nav img{height:54px}
    .hero{display:grid;grid-template-columns:1.05fr .95fr;gap:30px;align-items:center;padding:30px 0 70px}
    .hero h1{font-size:clamp(36px,5.6vw,62px);line-height:1.05;margin:0 0 16px}.hero h1 span{color:#4fe0c0}.hero p{color:#a8d3cc;font-size:18px;margin:0 0 26px;max-width:540px}
    .btn.primary{background:linear-gradient(135deg,#4fe0c0,#2bb3a0);color:#04201c;box-shadow:0 14px 30px -12px rgba(79,224,192,.7)}.btn.ghost{border:1px solid rgba(234,252,248,.25);color:#eafcf8}
    .mini{display:flex;gap:18px;margin-top:26px;flex-wrap:wrap}.mini div{font-size:14px;color:#a8d3cc}.mini b{display:block;font-size:22px;color:#f2b33d}
    .phone{justify-self:center;width:290px;height:590px;border-radius:44px;background:#05100f;padding:12px;box-shadow:0 40px 90px -30px rgba(0,0,0,.8),0 0 0 2px #1d3f3b,0 0 120px rgba(79,224,192,.18);transform:rotate(-4deg)}
    .screen{height:100%;border-radius:34px;overflow:hidden;background:radial-gradient(120% 60% at 0 0,#13615a,transparent 60%),#0a2623;padding:22px 16px;display:flex;flex-direction:column;gap:12px}
    .screen .lg{height:30px;align-self:flex-end}.screen .card{border-radius:18px;background:rgba(255,255,255,.07);border:1px solid #1d5a53;padding:14px}
    .screen .card small{color:#8fc9bf;font-size:11px;letter-spacing:.06em}.screen .card b{display:block;font-size:26px;color:#f2b33d}
    .screen .row{display:flex;gap:8px}.screen .chip{flex:1;border-radius:12px;padding:10px;background:rgba(255,255,255,.06);font-size:11px;color:#a9d8cf}.screen .chip b{font-size:16px;color:#eafcf8}
    .screen .start{margin:auto auto 4px;width:84px;height:84px;border-radius:50%;background:#f2b33d;color:#1c1604;display:grid;place-items:center;font-weight:800;box-shadow:0 0 0 6px rgba(242,179,61,.18)}
    .panel{background:rgba(10,38,35,.65);border:1px solid #1d5a53;border-radius:26px;padding:34px;backdrop-filter:blur(12px);margin-bottom:26px}
    .steps{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 26px}.steps .n{background:linear-gradient(135deg,#4fe0c0,#2bb3a0);color:#04201c}.steps p{color:#a8d3cc}
    .feat{padding:22px;border-radius:20px;background:rgba(255,255,255,.04);border:1px solid #1d5a53}.fi{background:rgba(79,224,192,.12);color:#4fe0c0}.feat p{color:#a8d3cc}.feat b{color:#f2b33d}
    .tg{background:rgba(79,224,192,.12);color:#4fe0c0}
    @media(max-width:860px){.hero{grid-template-columns:1fr}.phone{width:240px;height:490px;transform:none;margin-top:10px}.steps{grid-template-columns:1fr}.panel{padding:24px}}'''
    v4 = page('v4', v4_css, f'''
    <div class="wrap"><nav class="nav"><img src="/assets/logo-wide.png" alt="APRO BC"></nav>
    <section class="hero"><div><h1>{L['v4_h1']}</h1><p>{HERO_TEXT}</p>{ctas()}
      <div class="mini"><div><b data-k="reward">Rp1.100</b>{L['v4_mini1']}</div><div><b data-k="min_withdraw">Rp20.000</b>{L['v4_mini2']}</div><div><b>{L['v4_mini3b']}</b>{L['v4_mini3']}</div></div></div>
      <div class="phone"><div class="screen"><img class="lg" src="/assets/logo-wide.png" alt=""><div class="card"><small>{L['v4_ph_saldo']}</small><b>Rp248.600</b></div>
        <div class="row"><div class="chip">{L['v4_ph_sent']}<br><b>226</b></div><div class="chip">{L['v4_ph_t2']}<br><b>198</b></div></div>
        <div class="row"><div class="chip">{L['v4_ph_mode']}<br><b>Batch 20</b></div><div class="chip">{L['v4_ph_speed']}<br><b>{L['v4_ph_speed_v']}</b></div></div><div class="start">START</div></div></div></section>
    <section class="panel"><h2 class="sec">{L['guide_h']}</h2><p class="lead">{L['v4_guide_lead']}</p>{steps_html()}
      <div style="margin-top:24px">{ctas()}</div></section>
    <section style="padding:20px 0 10px"><h2 class="sec">{L['feat_h']}</h2><p class="lead">{L['v4_feat_lead']}</p>{feats_html()}</section></div>{FOOT}''')

    # ---------- 5. Bold Gradient (warna logo: teal-pink-emas) ----------
    v5_css = '''body{background:#120a24;color:#fff}
    .hero{position:relative;overflow:hidden;padding:30px 0 90px;background:linear-gradient(135deg,#14b8a6 0%,#7c3aed 48%,#ec4899 100%)}
    .hero::after{content:"";position:absolute;inset:auto -10% -1px;height:120px;background:#120a24;clip-path:ellipse(60% 100% at 50% 100%)}
    .blob{position:absolute;border-radius:50%;filter:blur(40px);opacity:.55}.b1{width:320px;height:320px;background:#fbbf24;top:-80px;right:-60px}.b2{width:260px;height:260px;background:#22d3ee;bottom:40px;left:-80px}
    .hero .wrap{position:relative;z-index:1;text-align:center}.hero img.logo{height:84px;filter:drop-shadow(0 8px 18px rgba(0,0,0,.35))}
    .hero h1{font-size:clamp(36px,6.5vw,70px);line-height:1.02;margin:16px auto;max-width:820px;text-shadow:0 6px 30px rgba(0,0,0,.25)}.hero p{max-width:620px;margin:0 auto 30px;font-size:18px;color:#fdf2ff}
    .ctas{justify-content:center}.btn.primary{background:#fff;color:#4c1d95;box-shadow:0 18px 40px -14px rgba(0,0,0,.5)}.btn.ghost{background:rgba(255,255,255,.14);border:1.5px solid rgba(255,255,255,.5);color:#fff}
    .pills{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-top:26px}.pills span{background:rgba(0,0,0,.22);padding:8px 16px;border-radius:999px;font-size:14px}.pills b{color:#fde68a}
    section.s{padding:60px 0}.sec{text-align:center}.lead{text-align:center;color:#c9b8ee}
    .steps{grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.steps li{flex-direction:column;padding:24px;border-radius:24px;background:linear-gradient(160deg,#21143f,#1a1033);border:1px solid #33215e}
    .steps li:nth-child(3n+1) .n{background:#14b8a6}.steps li:nth-child(3n+2) .n{background:#a855f7}.steps li:nth-child(3n) .n{background:#ec4899}.steps .n{color:#fff;border-radius:14px}.steps p{color:#c9b8ee}
    .feat{padding:24px;border-radius:24px;background:#1a1033;border:1px solid #33215e;transition:transform .2s}.feat:hover{transform:translateY(-4px) rotate(-.5deg)}
    .feat:nth-child(4n+1) .fi{background:rgba(20,184,166,.18);color:#5eead4}.feat:nth-child(4n+2) .fi{background:rgba(168,85,247,.18);color:#d8b4fe}.feat:nth-child(4n+3) .fi{background:rgba(236,72,153,.18);color:#f9a8d4}.feat:nth-child(4n) .fi{background:rgba(251,191,36,.18);color:#fde68a}
    .feat p{color:#c9b8ee}.feat b{color:#fde68a}.tg{background:rgba(255,255,255,.1)}
    .sticky{display:none}
    @media(max-width:860px){.steps{grid-template-columns:1fr}}
    @media(max-width:560px){.sticky{display:flex;position:fixed;left:12px;right:12px;bottom:12px;z-index:20;gap:8px}.sticky a{flex:1;justify-content:center;padding:12px}.foot{padding-bottom:110px}}'''
    v5 = page('v5', v5_css, f'''
    <section class="hero"><span class="blob b1"></span><span class="blob b2"></span><div class="wrap"><img class="logo" src="/assets/logo-wide.png" alt="APRO BC">
      <h1>{L['v5_h1']}</h1><p>{HERO_TEXT}</p>{ctas()}
      <div class="pills"><span>{L['v5_pill1']} <b data-k="reward">Rp1.100</b>{L['v5_pill1b']}</span><span>{L['v5_pill2']} <b data-k="min_withdraw">Rp20.000</b></span><span data-if="usdt">{L['v5_pill3']} <b>USDT</b></span></div></div></section>
    <section class="s"><div class="wrap"><h2 class="sec">{L['guide_h']}</h2><p class="lead">{L['v5_guide_lead']}</p>{steps_html()}</div></section>
    <section class="s" style="padding-top:0"><div class="wrap"><h2 class="sec">{L['feat_h']}</h2><p class="lead">{L['v5_feat_lead']}</p>{feats_html()}</div></section>
    <section class="wrap" style="text-align:center;padding-bottom:20px">{ctas()}</section>{FOOT}
    <div class="sticky"><a class="btn primary" href="/apk">{ic('download')}<span>{L['cta_apk']}</span></a><a class="btn ghost" href="/panduan{q}" style="background:#2a1a52">{ic('book')}<span>{L['v5_sticky_guide']}</span></a></div>''')


    return [v1, v2, v3, v4, v5]

for code in LANGS:
    L = json.load(open(os.path.join(I18N, f'landing.{code}.json'), encoding='utf-8'))
    for i, html in enumerate(build(L, code), 1):
        open(os.path.join(OUT, f'v{i}.{code}.html'), 'w', encoding='utf-8').write(html)
        if code == 'id':
            open(os.path.join(OUT, f'v{i}.html'), 'w', encoding='utf-8').write(html)
print('ok')
