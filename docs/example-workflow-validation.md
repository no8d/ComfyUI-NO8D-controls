# Example workflow validation — 2026-12-08

Real GPU execution on ComfyUI 0.47.4, frontend 1.61.16, Python 3.13.12,
PyTorch 2.12.1+cu130 and an RTX 3060 with 12 GB VRAM. Only this plugin was
enabled in an isolated local server. Nodes 2.0 was enabled for the two UI examples.

| Case | Result | Output | Total execution time |
| --- | --- | --- | --- |
| Controls example, local prompt variant | Passed | 1368 × 768, A/B preview | 75.516 s |
| Prompt Libraries, two imported test cards | Passed | 512 × 512 | 33.257 s |
| Reference Matched API example | Passed | 3072 × 3072 PNG | 212.530 s |
| Prompt Libraries, native Nodes 2.0 Run button | Passed | 512 × 512, custom and native previews | 29.191 s |
| Controls example, dataset saving enabled | Passed | 1368 × 768 PNG and matching caption | 70.764 s |

Times include different model loading/cache states. They are execution records,
not comparable performance benchmarks. All five prompt histories report success.

## Setup used

- The UI examples used `krea2_turbo_int8_convrot-b19a4f0be264.safetensors`,
  `qwen3vl_4b_int8_convrot.safetensors` and
  `qwenImageVAESharpKrea2_sharpFp32.safetensors`.
- The controls example used a saved local text prompt with Static Prompt muted.
  Its paid/external prompt API branch was not exercised.
- Prompt Libraries used two small cards imported into the isolated test user's
  library. The plugin still starts with an empty library and requires user import.
- The tiled example used ComfyUI's `example.png` as input, its original H3 model
  files, 3072-pixel target, six LCM/simple steps, CFG 1 and seed 833914818116436.
  This square case produced one tile; multi-tile image quality was not tested.

## Issues found and fixed

- Removed decorative `Label (rgthree)` nodes from both UI examples. Without
  rgthree, the original controls example failed submission with `missing_node_type`.
- Updated the examples' local model filenames, removed obsolete CLIP download
  metadata, and added setup instructions.
- Fixed legacy prompt-rule migration to update the live widget, positional values
  and named values. An old `Natural language` workflow now submits `Krea2` in
  Nodes 2.0. Added automated regression coverage.

## Limits

This validates these concrete inputs and branches, not every node interaction,
model, editing operation or hardware backend. No image-quality improvement is
claimed. Generate also displayed an extra native thumbnail below its custom
canvas in Nodes 2.0; this visual duplication did not block execution and remains
to be simplified without losing native image operations.

Raw histories, submitted prompts, output images, screenshots and the run index
are retained in the local test evidence folder outside the plugin installation.
The isolated server was stopped after the queue drained, and its renderer setting
was restored. No paid API request was sent.
