"""Shared paths of the vegetation pipeline."""
import os
ROOT = '/Users/shri/Desktop/shri/downhill'
SCR = '/private/tmp/claude-501/s/528686449658/scratchpad/plants'
SRC = SCR + '/src'          # untrusted downloads
WORK = SCR + '/work'        # intermediates
MASTERS = SCR + '/masters'  # lossless PNG masters of every shipped texture
OUT_PLANTS = ROOT + '/public/assets/plants'
OUT_TREES = ROOT + '/public/assets/trees'
for d in (WORK, MASTERS): os.makedirs(d, exist_ok=True)
