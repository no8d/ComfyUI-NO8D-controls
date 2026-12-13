import importlib.util
from pathlib import Path
import tempfile
import unittest

import torch


spec = importlib.util.spec_from_file_location(
    "no8d_save_under_test", Path(__file__).resolve().parents[1] / "save_image_text_dataset.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DatasetSaveTests(unittest.TestCase):
    def test_caption_only_collision_preserves_the_existing_text(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "00001.txt").write_text("original", encoding="utf-8")
            module.NO8DSaveImageTextDataset().save(
                torch.zeros(1, 2, 2, 3), folder_path=directory,
                caption="new", embed_metadata=False,
            )
            self.assertEqual((root / "00001.txt").read_text(encoding="utf-8"), "original")
            self.assertTrue((root / "00001_000001.png").is_file())
            self.assertEqual((root / "00001_000001.txt").read_text(encoding="utf-8"), "new\n")

    def test_numbered_caption_collision_is_skipped_too(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "image.png").write_bytes(b"original image")
            (root / "image_000001.txt").write_text("original caption", encoding="utf-8")
            result = module._unique_path(root / "image.png", with_caption=True)
            self.assertEqual(result.name, "image_000002.png")

    def test_image_only_save_does_not_reserve_unrelated_caption_names(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "image.txt").write_text("original", encoding="utf-8")
            self.assertEqual(module._unique_path(root / "image.png"), root / "image.png")


if __name__ == "__main__":
    unittest.main()
