#!/bin/zsh
# Rebuilds the rider from the CC0 MakeHuman data. About 7 minutes, one core for most of it.
#   BLENDER=/path/to/Blender  RIDER_SCRATCH=/big/tmp/folder  ./build.sh [first_stage] [out_dir]
# Stages: 1 body, 2 rest pose + rig, 3 patterns, 4 cloth, 5 helmet, 6 gloves/shoes, 7 uv atlas, 8 lods, 9 bake, 10 paint, 11 export
set -e
here=${0:a:h}
: ${BLENDER:=/private/tmp/claude-501/s/528686449658/scratchpad/tools/Blender.app/Contents/MacOS/Blender}
: ${RIDER_SCRATCH:=/private/tmp/claude-501/s/528686449658/scratchpad/rider}
export RIDER_SCRATCH
from=${1:-1}
out=${2:-$here/../../../public/assets/rider}
mkdir -p $RIDER_SCRATCH/dl $RIDER_SCRATCH/work $RIDER_SCRATCH/out
if [[ ! -d $RIDER_SCRATCH/dl/mh ]]; then
  git clone --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/makehuman.git $RIDER_SCRATCH/dl/mh
  git -C $RIDER_SCRATCH/dl/mh sparse-checkout set makehuman/data/3dobjs makehuman/data/rigs makehuman/data/targets/macrodetails makehuman/data/targets/torso
fi
run() { n=$1; shift; if (( n >= from )); then echo "== $*"; $BLENDER -b -t 4 --factory-startup --python-exit-code 3 --python $here/$1 -- ${@:2} 2>&1 | grep -v "^$\|^Blender\|^Fra" || true; [[ ${pipestatus[1]} == 0 ]]; fi }
run 1 s01_body.py
run 2 s02_rest.py
run 3 s03_garments.py
run 4 s04_sim.py pants
run 4 s04_sim.py jersey
run 5 s05_helmet.py
run 6 s06_hands_feet.py
run 7 s07_uv.py
run 8 s08_lod.py
run 9 s09_bake.py 2048 32
run 10 s10_paint.py
run 11 s11_export_data.py
node $here/export.mjs $RIDER_SCRATCH/work $out
