#!/usr/bin/env python3
"""Background removal for battle-map props (rembg + isnet-general-use, runs locally on CPU).
Usage: cutout.py in1.png out1.png [in2.png out2.png ...]"""
import sys
from rembg import remove, new_session
from PIL import Image

session = new_session("isnet-general-use")
args = sys.argv[1:]
for i in range(0, len(args), 2):
    src, dst = args[i], args[i + 1]
    out = remove(Image.open(src).convert("RGB"), session=session, post_process_mask=True)
    out.save(dst)
    print("cut", dst, flush=True)
