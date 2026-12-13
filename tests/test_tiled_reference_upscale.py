from pathlib import Path
import importlib
import json
import sys
import types
import unittest
from unittest import mock

import cv2
import torch


ROOT = Path(__file__).resolve().parent.parent
PACKAGE = "_no8d_h3_upscale_test"
package = types.ModuleType(PACKAGE)
package.__path__ = [str(ROOT)]
sys.modules[PACKAGE] = package
module = importlib.import_module(f"{PACKAGE}.tiled_reference_upscale")


def invoke(node_name, *args, **kwargs):
    node = module.NODE_CLASS_MAPPINGS[node_name]()
    return getattr(node, node.FUNCTION)(*args, **kwargs)


class NodeRegistrationTests(unittest.TestCase):
    def test_missing_opencv_is_reported_when_processing_not_at_registration(self):
        helpers = importlib.import_module(f"{PACKAGE}._tiled_reference_helpers")
        with mock.patch.object(helpers, "cv2", None):
            self.assertEqual(len(module.NODE_CLASS_MAPPINGS), 6)
            with self.assertRaisesRegex(RuntimeError, "requirements-tiled.txt"):
                invoke("NO8DRefTileSplit", torch.zeros(1, 8, 8, 3), 2048, 1536, 0)

    def test_six_nodes_are_registered(self):
        self.assertEqual(
            set(module.NODE_CLASS_MAPPINGS),
            {
                "NO8DRefTileSplit", "NO8DRefTilePrepare", "NO8DRefTileAttach",
                "NO8DRefTileAlign", "NO8DRefTileColorMatch", "NO8DRefTileStitch",
            },
        )


class SplitTests(unittest.TestCase):
    def test_original_planner_snapshot_and_nearest_reference(self):
        image = torch.arange(1 * 318 * 180 * 3, dtype=torch.float32).reshape(1, 318, 180, 3) / 100000
        tiles, bundle, seeds, references = invoke("NO8DRefTileSplit", image, 3072, 1536, 7)
        plan = bundle["plans"][0]
        reference = references[0]
        self.assertEqual(len(tiles), 2)
        self.assertEqual(seeds, [7, 8])
        self.assertEqual(plan["width"], 1739)
        self.assertEqual(plan["height"], 3072)
        self.assertEqual([tuple(p) for p in plan["xs"]], [(0, 1739)])
        self.assertEqual([tuple(p) for p in plan["ys"]], [(0, 1664), (1408, 3072)])
        expected = cv2.resize(image[0].numpy(), (1739, 3072), interpolation=cv2.INTER_NEAREST).clip(0, 1)
        self.assertTrue(torch.equal(reference[0], torch.from_numpy(expected)))
        self.assertTrue(torch.equal(tiles[0], reference[:, 0:1664, :]))
        self.assertTrue(torch.equal(tiles[1], reference[:, 1408:3072, :]))

    def test_seed_rollover(self):
        image = torch.zeros(1, 318, 180, 3)
        _, _, seeds, _ = invoke("NO8DRefTileSplit", image, 3072, 1536, (1 << 64) - 1)
        self.assertEqual(seeds, [(1 << 64) - 1, 0])


class PrepareTests(unittest.TestCase):
    def test_1024_downsizes_short_edge_and_aligns_to_32(self):
        tile = torch.rand(1, 1537, 1739, 3)
        prepared, width, height = invoke("NO8DRefTilePrepare", tile, "1024")
        self.assertEqual((width, height), (1760, 1568))
        self.assertEqual(tuple(prepared.shape), (1, 1024, 1152, 3))

    def test_tile_mode_preserves_scale_but_aligns_up(self):
        tile = torch.rand(1, 1537, 1739, 3)
        prepared, width, height = invoke("NO8DRefTilePrepare", tile, "tile")
        self.assertEqual((width, height), (1760, 1568))
        self.assertEqual(tuple(prepared.shape), (1, 1568, 1760, 3))

    def test_short_tile_is_not_upsampled_for_1024(self):
        tile = torch.rand(1, 700, 900, 3)
        prepared, width, height = invoke("NO8DRefTilePrepare", tile, "1024")
        self.assertEqual((width, height), (928, 704))
        self.assertEqual(tuple(prepared.shape), (1, 704, 928, 3))


class ConditioningTests(unittest.TestCase):
    def test_reference_is_attached_on_cpu_without_mutating_conditioning(self):
        helpers = types.ModuleType("node_helpers")
        helpers.conditioning_set_values = lambda value, updates: [
            [item[0], {**item[1], **updates}] for item in value
        ]
        sys.modules["node_helpers"] = helpers
        cond = [[torch.ones(1, 4), {"tag": "keep", "nested": {"value": 3}}]]
        before = [[item.clone() if isinstance(item, torch.Tensor) else dict(item) for item in row] for row in cond]
        latent = {"samples": torch.ones(1, 4, 8, 8)}
        (attached,) = invoke("NO8DRefTileAttach", cond, latent)
        self.assertNotEqual(id(attached), id(cond))
        self.assertEqual(cond[0][1], before[0][1])
        refs = attached[0][1]["minimax_refs"]
        self.assertEqual(len(refs), 1)
        self.assertEqual(refs[0]["latent"].device.type, "cpu")
        self.assertTrue(torch.equal(refs[0]["latent"], latent["samples"]))


class ImageOperationTests(unittest.TestCase):
    def test_align_restores_dimensions_without_mutating_inputs(self):
        generated = torch.rand(1, 96, 128, 3)
        reference = torch.rand(1, 73, 109, 3)
        before = generated.clone()
        (result,) = invoke("NO8DRefTileAlign", generated, reference)
        self.assertEqual(tuple(result.shape), tuple(reference.shape))
        self.assertTrue(torch.isfinite(result).all())
        self.assertTrue(torch.equal(generated, before))

    def test_color_methods_do_not_mutate_input(self):
        image = torch.rand(1, 64, 80, 3)
        reference = torch.rand(1, 64, 80, 3)
        before = image.clone()
        for method in ("none", "wavelet", "lab", "adain", "mkl"):
            (result,) = invoke("NO8DRefTileColorMatch", image, reference, method)
            self.assertEqual(tuple(result.shape), tuple(image.shape), method)
            self.assertTrue(torch.isfinite(result).all(), method)
            self.assertTrue(torch.equal(image, before), method)


class StitchTests(unittest.TestCase):
    def test_stitch_round_trip(self):
        image = torch.rand(1, 318, 180, 3)
        tiles, bundle, _, references = invoke("NO8DRefTileSplit", image, 3072, 1536, 1)
        (results,) = invoke("NO8DRefTileStitch", tiles, bundle)
        self.assertEqual(len(results), 1)
        result, reference = results[0], references[0]
        self.assertEqual(tuple(result.shape), (1, 3072, 1739, 3))
        self.assertTrue(torch.allclose(result, reference, atol=1e-6, rtol=0))


class WorkflowTests(unittest.TestCase):
    def test_reference_matched_workflow_uses_native_h3_and_separate_vae_reference(self):
        api = json.loads((ROOT / "examples/NO8D-Reference-Matched.api.json").read_text(encoding="utf-8"))
        custom = {
            "NO8DRefTileSplit", "NO8DRefTilePrepare", "NO8DRefTileAttach",
            "NO8DRefTileAlign", "NO8DRefTileColorMatch", "NO8DRefTileStitch",
        }
        self.assertEqual(sum(api[node]["class_type"] in custom for node in api), 6)
        self.assertNotIn("vae", api["8"]["inputs"])
        self.assertEqual(api["8"]["inputs"]["images.image_0"], ["7", 0])
        self.assertEqual(api["9"]["inputs"]["pixels"], ["7", 0])
        self.assertEqual(api["12"]["inputs"]["seed"], ["2", 2])


if __name__ == "__main__":
    unittest.main()
