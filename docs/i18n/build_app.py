"""Membuat kamus aplikasi worker: server/public/app/i18n/<lang>.json dari app_rows_*.py.
Jalankan dari folder repo: python3 docs/i18n/build_app.py
"""
import json, os, re, sys, importlib.util
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'server', 'public', 'app', 'i18n')
rows = []
for n in (1, 2, 3):
    spec = importlib.util.spec_from_file_location(f'r{n}', os.path.join(HERE, f'app_rows_{n}.py'))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); rows += m.ROWS
seen = {}
for r in rows:
    assert len(r) == 5, r
    if r[0] in seen and seen[r[0]] != r: sys.exit(f'Duplikat beda isi: {r[0]}')
    seen[r[0]] = r
    ph = set(re.findall(r'\{(\w+)\}', r[0]))
    for t in r[1:]:
        assert set(re.findall(r'\{(\w+)\}', t)) <= ph, ('isian tak dikenal', r)
rows = list(seen.values())
literal = lambda s: len(re.sub(r'\{\w+\}', '', s))
for i, code in enumerate(['en', 'zh', 'hi', 'ur'], 1):
    exact = {r[0]: r[i] for r in rows if '{' not in r[0]}
    pats = sorted([[r[0], r[i]] for r in rows if '{' in r[0]], key=lambda p: -literal(p[0]))
    json.dump({'t': exact, 'p': pats}, open(os.path.join(OUT, f'{code}.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(rows), 'baris')
