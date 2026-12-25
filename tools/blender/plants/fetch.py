"""Download the CC0 sources of the vegetation set into scratch (md5 checked, idempotent).
usage: python3 -I fetch.py [id ...]"""
import hashlib, json, os, subprocess, sys
SCR = '/private/tmp/claude-501/s/528686449658/scratchpad'
SRC = SCR + '/plants/src'
WANT = {  # id -> resolution
    'fir_tree_01_cards': '2k', 'pine_tree_01_cards': '2k', 'fern_02': '2k', 'grass_medium_01': '2k',
    'grass_medium_02': '2k', 'shrub_02': '2k', 'shrub_03': '2k', 'shrub_sorrel_01': '1k', 'nettle_plant': '2k',
    'flower_ursinia': '2k', 'periwinkle_plant': '2k', 'dandelion_01': '2k', 'tree_stump_01': '2k',
    'tree_stump_02': '2k', 'dead_tree_trunk': '2k', 'dead_tree_trunk_02': '2k', 'dry_branches_medium_01': '2k',
    'fir_sapling': '2k', 'quiver_tree_02': '2k', 'searsia_burchellii': '2k',
    'forest_leaves_04': '1k', 'forrest_ground_01': '1k',
}
ents = {e['id']: e for e in json.load(open(SCR + '/research-assets/manifest.json'))['entries']}
for i in (sys.argv[1:] or WANT):
    n = 0
    for f in ents[i]['files']:
        if f.get('res') != WANT.get(i, '2k'): continue
        dst = os.path.join(SRC, i, os.path.basename(f['path']) if '/textures/' not in f['path'] else 'textures/' + os.path.basename(f['path']))
        ok = lambda: os.path.exists(dst) and (not f.get('md5') or hashlib.md5(open(dst, 'rb').read()).hexdigest() == f['md5'])
        if not ok():
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            subprocess.run(['curl', '-sSL', '--retry', '5', '--retry-all-errors', '-A', 'asset-fetch/1.0', '-o', dst, f['url']], check=True)
            if not ok(): sys.exit('bad md5 ' + dst)
        n += f['bytes']
    print(i, round(n / 1e6, 1), 'MB ok', flush=True)
