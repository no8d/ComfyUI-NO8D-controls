# Third-party notices

## comfyui-krea2edit

`krea2_reference.py` contains a focused adaptation of the Krea2 source-token
injection developed in
[lbouaraba/comfyui-krea2edit](https://github.com/lbouaraba/comfyui-krea2edit).
The reviewed upstream revision is
`cae442e11b59bcba04ed82f4c01ffe3752531fe1` and is licensed under the
Apache License, Version 2.0.

Copyright belongs to the upstream contributors. The adapted implementation was
reduced to one internal reference, the v1.2 pixel-space `fit` geometry,
`ref_boost`, and image-grounded instruction encoding for NO8D-Generate.

## Goohaitools-comfyui: reference-matched tiled upscale

`tiled_reference_upscale.py` and `_tiled_reference_helpers.py` adapt adaptive
tile planning, nearest-neighbour reference resizing, 32-aligned reference
preparation, per-tile seed increments, ECC affine alignment, colour matching and
feathered blending from
[goohai/Goohaitools-comfyui](https://github.com/goohai/Goohaitools-comfyui),
`nodes/Minimax H3 图像高清修复 分块.py`, reviewed at revision
`728498e6a844ab5277981ba74dec8cb2063afd97` (2026-11-30).
Original author: goohai / 孤海. Copyright belongs to the upstream contributors.

Modifications Copyright (c) 2026 NO8D.

Modifications: the reference pipeline is exposed as six separate nodes
(`NO8DRefTileSplit`, `Prepare`, `Attach`, `Align`, `ColorMatch`, `Stitch`);
native loaders, `MiniMaxH3ImageConditioning`, `VAEEncode`, `ConditioningZeroOut`,
`KSampler` and `VAEDecode` stay visible in the workflow; multi-image batching was
added (the plan is emitted per image and the stitch node consumes it per image).
The upstream private progress route, compressed cache and global model-release
control are not copied.

These derivative modules are distributed under **GPL-3.0**, as supplied upstream;
the complete license is in `licenses/Goohaitools-GPL-3.0.txt`. They are not
covered by this repository's MIT grant. Distribution of a combined derivative
must retain the upstream notices and comply with the GPL terms.
