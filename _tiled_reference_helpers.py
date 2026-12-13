"""Reference tile planning, alignment, color matching and blending helpers."""

from __future__ import annotations

import math
import numpy as np

try:
    import cv2
except ImportError:
    cv2 = None


def require_opencv():
    if cv2 is None:
        raise RuntimeError("NO8D tile processing requires OpenCV. Install requirements-tiled.txt in ComfyUI's Python environment, then restart ComfyUI.")

OVERLAP = 256
FEATHER = 96
COLOR_METHODS = ["none", "wavelet", "lab", "adain", "mkl"]

def _axis_plans(length, lower, upper):
    plans = []
    if length <= upper: plans.append([(0, length)])
    max_count = max(1, math.ceil((length - OVERLAP) / (512 - OVERLAP)))
    for count in range(2, max_count + 1):
        needed = math.ceil((length + OVERLAP * (count - 1)) / (count * 32)) * 32
        for size in sorted({needed, max(needed, math.ceil(lower / 32) * 32)}):
            if size < min(512, length) or size > upper or size >= length: continue
            starts = [round(index * (length - size) / (count - 1)) for index in range(count)]
            if any(b - a > size - OVERLAP for a, b in zip(starts, starts[1:])): continue
            plans.append([(start, start + size) for start in starts])
    return plans

def tile_plan(width, height, output_long_edge, tile_size):
    scale = int(output_long_edge) / max(width, height)
    output_width, output_height = (max(1, round(side * scale)) for side in (width, height))
    tile_size = max(1536, min(4096, int(tile_size)))
    lower, upper = max(1536, tile_size - 512), min(4096, tile_size + 512)
    if max(output_width, output_height) < lower: return output_width, output_height, [(0, output_width)], [(0, output_height)]
    best = None; best_score = None
    for xs in _axis_plans(output_width, lower, upper):
        for ys in _axis_plans(output_height, lower, upper):
            tw, th = xs[0][1], ys[0][1]
            if not lower <= max(tw, th) <= upper: continue
            area = math.ceil(tw / 32) * 32 * math.ceil(th / 32) * 32 * len(xs) * len(ys)
            score = (area, len(xs) * len(ys), abs(max(tw, th) - tile_size), abs(tw - th))
            if best_score is None or score < best_score: best, best_score = (xs, ys), score
    if best is None: best = tuple(min(plans, key=lambda intervals: (sum(e-s for s,e in intervals), len(intervals))) for plans in (_axis_plans(output_width, lower, upper), _axis_plans(output_height, lower, upper)))
    return output_width, output_height, *best

def axis_blend(intervals, index):
    start, end = intervals[index]; left = (intervals[index-1][1] + start) / 2 if index else None; right = (end + intervals[index+1][0]) / 2 if index + 1 < len(intervals) else None
    keep_start = max(start, math.floor(left - FEATHER / 2)) if left is not None else start; keep_end = min(end, math.ceil(right + FEATHER / 2)) if right is not None else end
    positions = np.arange(keep_start, keep_end, dtype=np.float32) + .5; weights = np.ones(len(positions), dtype=np.float32)
    if left is not None: weights *= np.clip((positions - left + FEATHER / 2) / FEATHER, 0, 1)
    if right is not None: weights *= np.clip((right + FEATHER / 2 - positions) / FEATHER, 0, 1)
    return keep_start, keep_end, weights

def match_colors(image, reference, method):
    if method == "none": return image
    require_opencv()
    if method == "wavelet":
        low_image, low_reference = image, reference
        for radius in (1, 2, 4, 8, 16):
            kernel = np.zeros(2 * radius + 1, dtype=np.float32); kernel[[0, radius, 2 * radius]] = (.25, .5, .25)
            low_image = cv2.sepFilter2D(low_image, -1, kernel, kernel, borderType=cv2.BORDER_REPLICATE); low_reference = cv2.sepFilter2D(low_reference, -1, kernel, kernel, borderType=cv2.BORDER_REPLICATE)
        return np.clip(image - low_image + low_reference, 0, 1)
    working, guide = (cv2.cvtColor(image, cv2.COLOR_RGB2LAB), cv2.cvtColor(reference, cv2.COLOR_RGB2LAB)) if method == "lab" else (image, reference)
    stride = max(1, math.ceil(max(image.shape[:2]) / 256)); src = working[::stride,::stride].reshape(-1,3).astype(np.float64); ref = guide[::stride,::stride].reshape(-1,3).astype(np.float64); sm, rm = src.mean(0), ref.mean(0)
    if method == "mkl":
        sc, rc = src - sm, ref - rm
        source_cov = sc.T @ sc / max(1, len(src) - 1); reference_cov = rc.T @ rc / max(1, len(ref) - 1)
        values, vectors = np.linalg.eigh(source_cov); roots = np.sqrt(np.maximum(values, 1e-8)); source_root = (vectors * roots) @ vectors.T; source_inverse = (vectors / roots) @ vectors.T
        values, vectors = np.linalg.eigh(source_root @ reference_cov @ source_root); middle_root = (vectors * np.sqrt(np.maximum(values, 0))) @ vectors.T
        transform = source_inverse @ middle_root @ source_inverse
    else: transform = np.diag(ref.std(0) / np.maximum(src.std(0), 1e-6))
    matrix = np.column_stack((transform, rm - transform @ sm)).astype(np.float32); result = cv2.transform(working, matrix)
    if method == "lab": result = cv2.cvtColor(result, cv2.COLOR_LAB2RGB)
    return np.clip(result, 0, 1)


def _registration_image(image, size):
    small = cv2.resize(image, size, interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small[..., :3], cv2.COLOR_RGB2GRAY)
    return cv2.GaussianBlur(gray, (0, 0), 1.5)


def _correlation(reference, aligned):
    return cv2.computeECC(reference[4:-4, 4:-4], aligned[4:-4, 4:-4])


def _local_offsets(reference, aligned):
    height, width = reference.shape
    rows = np.linspace(0, height - 1, 7).round().astype(int)
    columns = np.linspace(0, width - 1, 7).round().astype(int)
    radius, limit = max(24, min(height, width) // 7), min(height, width) * 0.01
    offsets = np.zeros((len(rows), len(columns), 2), dtype=np.float32)
    for row, y in enumerate(rows):
        for column, x in enumerate(columns):
            window = np.s_[max(0, y - radius):y + radius + 1, max(0, x - radius):x + radius + 1]
            fixed, moving = reference[window].copy(), aligned[window].copy()
            if min(fixed.std(), moving.std()) < 0.015:
                continue
            try:
                score, matrix = cv2.findTransformECC(fixed, moving, np.eye(2, 3, dtype=np.float32), cv2.MOTION_TRANSLATION,
                    (cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 35, 1e-5))
                delta = matrix[:, 2]
                corrected = cv2.warpAffine(moving, matrix, fixed.shape[::-1], flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT_101)
                if score >= 0.94 and np.linalg.norm(delta) <= limit and _correlation(fixed, corrected) > _correlation(fixed, moving) + 0.0001:
                    offsets[row, column] = delta
            except cv2.error:
                continue
    grid_x, grid_y = np.meshgrid(np.interp(np.arange(width), columns, np.arange(len(columns))).astype(np.float32), np.interp(np.arange(height), rows, np.arange(len(rows))).astype(np.float32))
    return cv2.GaussianBlur(cv2.remap(offsets, grid_x, grid_y, cv2.INTER_LINEAR), (0, 0), 4)


def align_image(reference, generated):
    require_opencv()
    height, width = generated.shape[:2]
    scale = min(1.0, 640 / max(height, width))
    small_width, small_height = round(width * scale), round(height * scale)
    if min(small_width, small_height) < 64:
        return generated
    size = (small_width, small_height)
    fixed, moving = _registration_image(reference, size), _registration_image(generated, size)
    if min(fixed.std(), moving.std()) < 0.01:
        return generated
    try:
        score, matrix = cv2.findTransformECC(fixed, moving, np.eye(2, 3, dtype=np.float32), cv2.MOTION_AFFINE,
            (cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 100, 1e-6))
    except cv2.error:
        return generated
    linear = matrix[:, :2]
    corners = np.array([[0, 0], [0, small_height - 1], [small_width - 1, 0], [small_width - 1, small_height - 1]])
    if score < 0.94 or not np.isfinite(matrix).all() or np.max(np.abs(linear - np.eye(2))) > 0.025 or np.max(np.abs(corners @ (linear - np.eye(2)).T + matrix[:, 2])) > 0.035 * min(size):
        return generated
    aligned = cv2.warpAffine(moving, matrix, size, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REFLECT_101)
    base_score, aligned_score = _correlation(fixed, moving), _correlation(fixed, aligned)
    if aligned_score < base_score:
        matrix, aligned, aligned_score = np.eye(2, 3, dtype=np.float32), moving, base_score
    flow = _local_offsets(fixed, aligned)
    x, y = np.meshgrid(np.arange(small_width, dtype=np.float32), np.arange(small_height, dtype=np.float32))
    px, py = x + flow[..., 0], y + flow[..., 1]
    map_x, map_y = matrix[0, 0] * px + matrix[0, 1] * py + matrix[0, 2], matrix[1, 0] * px + matrix[1, 1] * py + matrix[1, 2]
    local = cv2.remap(moving, map_x, map_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)
    if _correlation(fixed, local) <= aligned_score + 0.000025:
        if aligned_score <= base_score + 0.000025:
            return generated
        map_x, map_y = matrix[0, 0] * x + matrix[0, 1] * y + matrix[0, 2], matrix[1, 0] * x + matrix[1, 1] * y + matrix[1, 2]
    dx = cv2.resize(map_x - x, (width, height), interpolation=cv2.INTER_LINEAR) * (width / small_width)
    dy = cv2.resize(map_y - y, (width, height), interpolation=cv2.INTER_LINEAR) * (height / small_height)
    dx += np.arange(width, dtype=np.float32)
    dy += np.arange(height, dtype=np.float32)[:, None]
    return cv2.remap(generated, dx, dy, cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REFLECT_101)


__all__ = ["COLOR_METHODS", "align_image", "axis_blend", "match_colors", "tile_plan"]
