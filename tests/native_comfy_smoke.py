"""Run against an installed ComfyUI; sampling uses a small deterministic stand-in."""
import asyncio
import importlib.util
from pathlib import Path
import sys
import tempfile
import types


PLUGIN = Path(__file__).resolve().parents[1]
COMFY = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else PLUGIN.parents[1]
sys.path.insert(0, str(COMFY))
sys.argv = ["no8d-smoke", "--cpu", "--disable-assets"]

import torch
from PIL import Image
import execution
import folder_paths
import nodes
import server
from app.assets.manager import NoAssets
from comfy.cli_args import args


def main():
    loop = asyncio.new_event_loop()
    instance = server.PromptServer(loop, NoAssets(args))
    # Optional OpenCV must not be required to register unrelated nodes.
    sys.modules["cv2"] = None
    spec = importlib.util.spec_from_file_location(
        "no8d_native_smoke", PLUGIN / "__init__.py", submodule_search_locations=[str(PLUGIN)]
    )
    plugin = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = plugin
    spec.loader.exec_module(plugin)
    assert len(plugin.NODE_CLASS_MAPPINGS) == 26
    for cls in plugin.NODE_CLASS_MAPPINGS.values():
        if hasattr(cls, "define_schema"):
            cls.define_schema()
        else:
            cls.INPUT_TYPES()
    nodes.NODE_CLASS_MAPPINGS.update(plugin.NODE_CLASS_MAPPINGS)

    calls = {"model": 0, "sample": 0}

    class ModelSource:
        @classmethod
        def INPUT_TYPES(cls):
            return {"required": {}}

        RETURN_TYPES = ("MODEL", "CONDITIONING", "VAE")
        FUNCTION = "load"

        def load(self):
            calls["model"] += 1
            config = types.SimpleNamespace(unet_config={"image_model": "krea2"})
            model = types.SimpleNamespace(model=types.SimpleNamespace(model_config=config))
            vae = types.SimpleNamespace(decode=lambda samples: torch.zeros(1, 64, 64, 3))
            return model, [[torch.zeros(1, 2, 3), {}]], vae

    class Sampler(nodes.KSampler):
        def sample(self, model, seed, steps, cfg, sampler_name, scheduler, positive, negative, latent_image, denoise=1):
            calls["sample"] += 1
            return (latent_image,)

    nodes.NODE_CLASS_MAPPINGS["NO8DSmokeSource"] = ModelSource
    nodes.NODE_CLASS_MAPPINGS["KSampler"] = Sampler
    with tempfile.TemporaryDirectory() as directory:
        folder_paths.set_input_directory(directory)
        folder_paths.set_temp_directory(directory)
        Image.new("RGB", (8, 8), "red").save(Path(directory) / "manual.png")
        prompt = {
            "source": {"class_type": "NO8DSmokeSource", "inputs": {}},
            "latent": {"class_type": "EmptyLatentImage", "inputs": {"width": 64, "height": 64, "batch_size": 1}},
            "generate": {"class_type": "NO8DGenerate", "inputs": {
                "model": ["source", 0], "positive": ["source", 1],
                "vae": ["source", 2], "latent": ["latent", 0],
                "steps": 1, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple",
                "seed": 1, "denoise": 1.0, "mask_feather": 0, "canvas": "{}",
            }},
        }
        executor = execution.PromptExecutor(instance, cache_args={"ram": 0, "ram_inactive": 0})
        for index in range(2):
            executor.execute(prompt, f"no8d-smoke-{index}", execute_outputs=["generate"])
            assert executor.success, executor.status_messages
        assert calls == {"model": 1, "sample": 1}, calls
        prompt["generate"]["inputs"]["cfg"] = 2.0
        executor.execute(prompt, "no8d-smoke-change", execute_outputs=["generate"])
        assert executor.success, executor.status_messages
        assert calls == {"model": 1, "sample": 2}, calls

        # A raw model connection is unresolved on the manual image path.
        prompt["generate"]["inputs"]["model"] = ["unused", 0]
        prompt["unused"] = {"class_type": "NO8DSmokeSource", "inputs": {}}
        prompt["generate"]["inputs"]["canvas"] = '{"manual_output_file":"manual.png"}'
        executor.execute(prompt, "no8d-smoke-manual", execute_outputs=["generate"])
        assert executor.success, executor.status_messages
        assert calls == {"model": 1, "sample": 2}, calls
    loop.close()
    print("26 node schemas, native graph execution, subgraph caching and lazy manual output passed.")


if __name__ == "__main__":
    main()
