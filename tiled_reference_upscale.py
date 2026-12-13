"""MiniMax H3 tile nodes for classic ComfyUI registration."""
from __future__ import annotations
import math
import numpy as np
import torch
from ._tiled_reference_helpers import COLOR_METHODS, align_image, axis_blend, cv2, match_colors, require_opencv, tile_plan

def _image(value, who, *, batch=True):
    if not isinstance(value, torch.Tensor) or value.ndim != 4 or value.shape[-1] != 3:
        raise ValueError(f"{who} expects a BHWC RGB IMAGE tensor.")
    if min(value.shape[:3]) < 1 or (not batch and value.shape[0] != 1):
        raise ValueError(f"{who} received an invalid image.")
    return value.float() if not torch.is_floating_point(value) else value

def _conditioning_to_cpu(value):
    if isinstance(value, torch.Tensor): return value.detach().cpu()
    if isinstance(value, dict): return {k: _conditioning_to_cpu(v) for k, v in value.items()}
    if isinstance(value, list): return [_conditioning_to_cpu(v) for v in value]
    if isinstance(value, tuple): return tuple(_conditioning_to_cpu(v) for v in value)
    return value

class NO8DRefTileSplit:
    CATEGORY, FUNCTION, INPUT_IS_LIST = "NO8D/H3", "split", True
    RETURN_TYPES, RETURN_NAMES = ("IMAGE", "NO8D_H3_TILE_PLAN", "INT", "IMAGE"), ("tiles", "plan", "seeds", "reference")
    OUTPUT_IS_LIST = (True, False, True, True)
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"image": ("IMAGE",), "output_long_edge": ("INT", {"default": 3072, "min": 2048, "max": 12800, "step": 256}), "tile_size": ("INT", {"default": 3072, "min": 1536, "max": 4096, "step": 256}), "seed": ("INT", {"default": 833914818116436, "min": 0, "max": 0xffffffffffffffff, "control_after_generate": True})}}
    def split(self, image, output_long_edge, tile_size, seed):
        require_opencv()
        def first(value):
            return value[0] if isinstance(value, (list, tuple)) else value
        images = list(image) if isinstance(image, (list, tuple)) else [image]
        long_edge, tile, base_seed = int(first(output_long_edge)), int(first(tile_size)), int(first(seed))
        tiles, plans, seeds, references = [], [], [], []
        for picture in images:
            frame = _image(picture, "NO8D Ref Tile Split")
            ow, oh, xs, ys = tile_plan(frame.shape[2], frame.shape[1], long_edge, tile)
            frames = frame.detach().cpu().float().numpy()
            reference = torch.from_numpy(np.stack([cv2.resize(one, (ow, oh), interpolation=cv2.INTER_NEAREST) for one in frames])).clamp_(0, 1)
            batch, count = int(reference.shape[0]), len(xs) * len(ys)
            tiles += [reference[b:b + 1, top:bottom, left:right, :].clone() for b in range(batch) for top, bottom in ys for left, right in xs]
            seeds += [(base_seed + len(seeds) + i) % (1 << 64) for i in range(batch * count)]
            plans.append({"xs": tuple(tuple(p) for p in xs), "ys": tuple(tuple(p) for p in ys), "width": ow, "height": oh, "batch_size": batch, "tile_count": count, "reference": reference})
            references.append(reference)
        return tiles, {"plans": plans, "tile_count": len(tiles)}, seeds, references

class NO8DRefTilePrepare:
    CATEGORY, FUNCTION = "NO8D/H3", "prepare"
    RETURN_TYPES, RETURN_NAMES = ("IMAGE", "INT", "INT"), ("reference", "width", "height")
    @classmethod
    def INPUT_TYPES(cls): return {"required": {"tile": ("IMAGE",), "vision_size": (["tile", "1024", "1280", "1536", "1792", "2048"], {"default": "1024"})}}
    def prepare(self, tile, vision_size="1024"):
        require_opencv()
        tile = _image(tile, "NO8D Ref Tile Prepare", batch=False)
        ref = tile[0].detach().cpu().float().numpy(); h, w = ref.shape[:2]; prepared = ref
        if vision_size != "tile":
            scale = int(vision_size) / min(w, h); rw, rh = (max(32, round(s * scale / 32) * 32) for s in (w, h))
            if max(rw, rh) < max(w, h): prepared = cv2.resize(ref, (rw, rh), interpolation=cv2.INTER_CUBIC)
        ph, pw = prepared.shape[:2]; aw, ah = math.ceil(pw / 32) * 32, math.ceil(ph / 32) * 32
        if (aw, ah) != (pw, ph): prepared = cv2.resize(prepared, (aw, ah), interpolation=cv2.INTER_CUBIC)
        return torch.from_numpy(np.clip(prepared, 0, 1)).unsqueeze(0), math.ceil(w / 32) * 32, math.ceil(h / 32) * 32

class NO8DRefTileAttach:
    CATEGORY, FUNCTION = "NO8D/H3", "attach"
    RETURN_TYPES, RETURN_NAMES = ("CONDITIONING",), ("positive",)
    @classmethod
    def INPUT_TYPES(cls): return {"required": {"positive": ("CONDITIONING",), "reference_latent": ("LATENT",)}}
    def attach(self, positive, reference_latent):
        import node_helpers
        samples = reference_latent["samples"]
        refs = {"minimax_refs": [{"kind": "image", "latent_h": samples.shape[-2], "latent_w": samples.shape[-1], "latent": samples}]}
        return (_conditioning_to_cpu(node_helpers.conditioning_set_values(positive, refs)),)

class NO8DRefTileAlign:
    CATEGORY, FUNCTION = "NO8D/H3", "align"
    RETURN_TYPES, RETURN_NAMES = ("IMAGE",), ("image",)
    @classmethod
    def INPUT_TYPES(cls): return {"required": {"generated": ("IMAGE",), "reference": ("IMAGE",)}}
    def align(self, generated, reference):
        require_opencv()
        generated, reference = _image(generated, "NO8D Ref Tile Align"), _image(reference, "NO8D Ref Tile Align")
        if generated.shape[0] != 1 or reference.shape[0] != 1: raise ValueError("Tile Align expects one frame.")
        ref, frame = reference[0].detach().cpu().float().numpy(), generated[0].detach().cpu().float().numpy()
        if frame.shape[:2] != ref.shape[:2]: frame = np.clip(cv2.resize(frame, (ref.shape[1], ref.shape[0]), interpolation=cv2.INTER_CUBIC), 0, 1)
        return (torch.from_numpy(np.clip(align_image(ref, frame), 0, 1)).unsqueeze(0),)

class NO8DRefTileColorMatch:
    CATEGORY, FUNCTION = "NO8D/H3", "match"
    RETURN_TYPES, RETURN_NAMES = ("IMAGE",), ("image",)
    @classmethod
    def INPUT_TYPES(cls): return {"required": {"image": ("IMAGE",), "reference": ("IMAGE",), "method": (COLOR_METHODS, {"default": "none"})}}
    def match(self, image, reference, method):
        require_opencv()
        image, reference = _image(image, "NO8D Ref Tile Color Match"), _image(reference, "NO8D Ref Tile Color Match")
        if image.shape[0] != 1 or reference.shape[0] != 1: raise ValueError("Color Match expects one frame.")
        frame, guide = image[0].detach().cpu().float().numpy(), reference[0].detach().cpu().float().numpy()
        if frame.shape[:2] != guide.shape[:2]: guide = cv2.resize(guide, (frame.shape[1], frame.shape[0]), interpolation=cv2.INTER_CUBIC)
        return (torch.from_numpy(np.clip(match_colors(frame, guide, method), 0, 1)).unsqueeze(0),)

class NO8DRefTileStitch:
    CATEGORY, FUNCTION, INPUT_IS_LIST = "NO8D/H3", "stitch", True
    RETURN_TYPES, RETURN_NAMES = ("IMAGE",), ("image",)
    OUTPUT_IS_LIST = (True,)
    @classmethod
    def INPUT_TYPES(cls): return {"required": {"tiles": ("IMAGE",), "plan": ("NO8D_H3_TILE_PLAN",)}}
    @staticmethod
    def _flatten(value):
        flat = []
        for item in (value if isinstance(value, (list, tuple)) else [value]):
            if isinstance(item, (list, tuple)):
                flat.extend(item)
            else:
                flat.append(item)
        return flat
    def _stitch_one(self, tiles, plan):
        count = int(plan["tile_count"]); expected = int(plan["batch_size"]) * count
        if len(tiles) != expected: raise ValueError(f"Expected {expected} tiles, got {len(tiles)}.")
        ref, xs, ys = _image(plan["reference"], "NO8D Ref Tile Stitch"), plan["xs"], plan["ys"]
        checked = [_image(t, "NO8D Ref Tile Stitch", batch=False) for t in tiles]; xb = [axis_blend(xs, i) for i in range(len(xs))]; yb = [axis_blend(ys, i) for i in range(len(ys))]
        result = torch.zeros((ref.shape[0], plan["height"], plan["width"], 3), dtype=torch.float32)
        for b in range(ref.shape[0]):
            canvas = result[b].numpy()
            for r, (top, bottom) in enumerate(ys):
                y0, y1, wy = yb[r]
                for c, (left, right) in enumerate(xs):
                    x0, x1, wx = xb[c]; tile = checked[b * count + r * len(xs) + c][0].detach().cpu().float().numpy()
                    canvas[y0:y1, x0:x1] += tile[y0 - top:y1 - top, x0 - left:x1 - left] * (wy[:, None] * wx[None, :])[..., None]
        return result.clamp_(0, 1)
    def stitch(self, tiles, plan):
        tiles = self._flatten(tiles)
        plans = self._flatten(plan) if isinstance(plan, (list, tuple)) else [plan]
        single_plan = {}
        for candidate in plans:
            if isinstance(candidate, dict):
                single_plan = candidate
                break
        per_image = single_plan.get("plans") if isinstance(single_plan, dict) else None
        if not per_image:
            raise ValueError("Tile Stitch received no plan; connect NO8D Ref Tile Split's plan output.")
        outs, index = [], 0
        for one in per_image:
            needed = int(one["batch_size"]) * int(one["tile_count"]); chunk = tiles[index:index + needed]; index += needed
            if len(chunk) != needed: raise ValueError(f"Plan needs {needed} tiles, got {len(chunk)}.")
            outs.append(self._stitch_one(chunk, one))
        if index != len(tiles): raise ValueError(f"{len(tiles) - index} tiles left over after {len(per_image)} images.")
        return (outs,)

NODE_CLASS_MAPPINGS = {"NO8DRefTileSplit": NO8DRefTileSplit, "NO8DRefTilePrepare": NO8DRefTilePrepare, "NO8DRefTileAttach": NO8DRefTileAttach, "NO8DRefTileAlign": NO8DRefTileAlign, "NO8DRefTileColorMatch": NO8DRefTileColorMatch, "NO8DRefTileStitch": NO8DRefTileStitch}
NODE_DISPLAY_NAME_MAPPINGS = {"NO8DRefTileSplit": "NO8D Ref Tile Split", "NO8DRefTilePrepare": "NO8D Ref Tile Prepare", "NO8DRefTileAttach": "NO8D Ref Tile Attach", "NO8DRefTileAlign": "NO8D Ref Tile Align", "NO8DRefTileColorMatch": "NO8D Ref Tile Color Match", "NO8DRefTileStitch": "NO8D Ref Tile Stitch"}



