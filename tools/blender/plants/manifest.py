"""Step 9: public/assets/plants.json"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from paths import *
L = lambda n: json.load(open(f'{WORK}/{n}.json')) if os.path.exists(f'{WORK}/{n}.json') else {}
T, P, D, I = L('trees'), L('plants'), L('dead'), L('imp')
TRANS = dict(fir='#7fa016', pine='#8a9a1e', under='#8fae2a', meadow='#a5ad3a', dead='#000000', desert='#8a8f3a')
SW = dict(treeA=[20, 45, 75], treeB=[16, 38, 65], treeC=[18, 42, 70], snag=[14, 32, 140], sapling=[9, 22, 60], bush=[8, 20, 55], fern=[7, 17, 45], grass=[6, 14, 35], flower=[6, 14, 32], debris=[6, 14, 28], log=[12, 30, 90], stump=[10, 26, 70], meadow=[6, 14, 35], alpine=[6, 14, 32], dryshrub=[8, 20, 50], quiver=[14, 35, 120], searsia=[14, 35, 90])
out = []
for src in (T, P, D):
    for i, e in src.items():
        kind, v = i.rsplit('_', 1); fam = e['fam']; tree = kind.startswith('tree'); d = 'trees' if tree else 'plants'; tr = e.get('trunk')
        if not os.path.exists(f'{ROOT}/public/assets/{d}/{i}.glb'): print('missing', i); continue
        if tree or kind == 'snag': col = dict(type='cylinder', r=round(tr * 1.08, 3), h=round(min(e['height'], 8 if tree else e['height']), 2))
        elif kind == 'quiver': col = dict(type='cylinder', r=tr, h=round(e['height'], 2))
        elif kind == 'stump': col = dict(type='ellipsoid', rx=round(e['size'][0] * .30, 2), ry=round(e['height'], 2), rz=round(e['size'][2] * .30, 2))
        elif kind == 'log': b = e['box']; col = dict(type='capsule', axis='x', halfLength=round((b[1][0] - b[0][0]) / 2 * .94, 2), r=.25 if v == '1' else .36, y=.19 if v == '1' else .22)
        else: col = 'none'
        leaf = dict(leafColor=f'plants/{fam}_leaf_color.ktx2', leafNormal=f'plants/{fam}_leaf_normal.ktx2') if fam != 'dead' and not (fam == 'desert' and kind == 'quiver') else {}
        bf = None if fam in ('under', 'meadow') or (fam == 'desert' and kind != 'quiver') else fam; bark = {} if bf is None else dict(barkColor=f'plants/{bf}_bark_color.ktx2', barkNormal=f'plants/{bf}_bark_normal.ktx2', barkOrm=f'plants/{bf}_bark_orm.ktx2')
        biome = {'meadow': ['highline'], 'desert': ['canyon']}.get(fam, ['evergreen'] + (['highline'] if fam in ('fir', 'pine') and kind not in ('snag',) else []))
        r = dict(id=i, kind=kind, variant=int(v), biome=biome, family=fam, file=f'{d}/{i}.glb', height=round(e['height'], 3), radius=round(e['radius'], 3), lods=e['tris'], switch=SW[kind], trunkRadius=tr or 0, collision=col, alphaTest=.4, translucency=TRANS[fam], textures={**leaf, **bark})
        if kind == 'searsia': r['collision'] = dict(type='cylinder', r=.18, h=1.2); r['trunkRadius'] = .18
        if i in I and tree: r['imp'] = dict(color=f'trees/{i}_imp_color.ktx2', normal=f'trees/{i}_imp_normal.ktx2', w=I[i]['w'], h=I[i]['h'], views=8, y0=0)
        out.append(r)
json.dump(out, open(f'{ROOT}/public/assets/plants.json', 'w'), indent=1); print(len(out), 'entries')
