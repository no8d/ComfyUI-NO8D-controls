import importlib.util
import math
from pathlib import Path
import sys
import types
import unittest
from unittest import mock
import weakref

import torch
import torch.nn.functional as F


def _load_module():
    comfy = types.ModuleType("comfy")
    comfy.ldm = types.ModuleType("comfy.ldm")
    comfy.ldm.common_dit = types.ModuleType("comfy.ldm.common_dit")
    comfy.ldm.common_dit.pad_to_patch_size = lambda value, patch, **kwargs: F.pad(
        value, (0, -value.shape[-1] % patch[1], 0, -value.shape[-2] % patch[0]),
        mode=kwargs.get("padding_mode", "replicate"),
    )
    comfy.utils = types.ModuleType("comfy.utils")
    comfy.patcher_extension = types.ModuleType("comfy.patcher_extension")
    comfy.patcher_extension.WrappersMP = types.SimpleNamespace(
        OUTER_SAMPLE="outer_sample", DIFFUSION_MODEL="diffusion_model"
    )
    comfy.patcher_extension.add_wrapper_with_key = lambda kind, key, fn, options: options.setdefault("wrappers", {}).setdefault(kind, []).append(fn)
    layers = types.ModuleType("comfy.ldm.flux.layers")
    layers.timestep_embedding = lambda timestep, dim: torch.zeros(len(timestep), dim)
    replacements = {
        "comfy": comfy, "comfy.ldm": comfy.ldm,
        "comfy.ldm.common_dit": comfy.ldm.common_dit,
        "comfy.utils": comfy.utils, "comfy.patcher_extension": comfy.patcher_extension,
        "comfy.ldm.flux.layers": layers,
    }
    with mock.patch.dict(sys.modules, replacements):
        path = Path(__file__).resolve().parents[1] / "krea2_reference.py"
        spec = importlib.util.spec_from_file_location("no8d_krea_reference_under_test", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


module = _load_module()


class ReferenceForwardTests(unittest.TestCase):
    def test_target_roundtrip_and_post_input_patch_keep_block_metadata(self):
        seen = []

        def block(value, time, frequencies, bias, transformer_options):
            seen.append((transformer_options["block_index"], transformer_options["total_blocks"], transformer_options["block_type"], transformer_options["img_slice"]))
            return value

        model = types.SimpleNamespace(
            patch=2, channels=3, tdim=3, first=lambda value: value,
            _unpack_context=lambda value: value, tmlp=lambda value: value,
            tproj=lambda value: value, txtfusion=lambda value, **kwargs: value,
            txtmlp=lambda value: value, pe_embedder=lambda value: value,
            blocks=[block, block], last=lambda value, time: value,
        )
        target = torch.arange(45, dtype=torch.float32).reshape(1, 3, 3, 5)
        source = torch.zeros_like(target)
        context = torch.zeros(1, 2, 12)
        options = {}
        result = module._krea2_edit_forward(model, target, torch.zeros(1), context, source, options)
        self.assertTrue(torch.equal(result, target))
        self.assertEqual(options, {})
        self.assertEqual(seen, [(0, 2, "single", [2, 14]), (1, 2, "single", [2, 14])])

        def patch(values):
            return {**values, "img": values["img"] + 1}

        options = {"patches": {"post_input": [patch]}}
        result = module._krea2_edit_forward(model, target, torch.zeros(1), context, source, options)
        self.assertTrue(torch.equal(result, target + 1))
        self.assertNotIn("block_index", options)

    def test_default_reference_strength_needs_no_dense_mask(self):
        self.assertIsNone(module._reference_attention_bias(1, 2, 4, 4, "cpu", torch.float32))
        bias = module._reference_attention_bias(2, 2, 4, 4, "cpu", torch.float32)
        self.assertEqual(tuple(bias.shape), (1, 1, 10, 10))
        self.assertTrue(torch.allclose(bias[0, 0, 6:, 2:6], torch.full((4, 4), math.log(2))))
        self.assertEqual(torch.count_nonzero(bias).item(), 16)


class ReferenceCacheTests(unittest.TestCase):
    def test_pixel_cache_is_discarded_after_each_sample_and_after_failure(self):
        class Patcher:
            def __init__(self):
                self.model = types.SimpleNamespace(process_latent_in=lambda value: value)
                self.model_options = {"transformer_options": {}}

            def clone(self):
                return Patcher()

        patched, = module.NO8DKrea2ReferenceModel.patch(Patcher(), {"samples": torch.zeros(1, 3, 2, 2)})
        original = patched.model_options["transformer_options"]
        sample = original["wrappers"]["outer_sample"][0]
        refs = []

        class Executor:
            class_obj = patched

            def __call__(self, fail=False):
                cache = patched.model_options["transformer_options"]["no8d_krea2_pixel_cache"]
                self_test.assertEqual(cache, {})
                cache["latent"] = torch.zeros(3)
                refs.append(weakref.ref(cache["latent"]))
                if fail:
                    raise RuntimeError("sample failed")
                return "sampled"

        self_test = self
        self.assertEqual(sample(Executor()), "sampled")
        self.assertEqual(sample(Executor()), "sampled")
        with self.assertRaisesRegex(RuntimeError, "sample failed"):
            sample(Executor(), fail=True)
        self.assertIs(patched.model_options["transformer_options"], original)
        self.assertTrue(all(ref() is None for ref in refs))
