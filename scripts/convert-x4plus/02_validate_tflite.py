#!/usr/bin/env python
"""Numeric gate — fp16 x4plus tflite vs PyTorch reference.

    source ~/onnx2tf-env/bin/activate
    python scripts/convert-x4plus/02_validate_tflite.py

Runs 5 random 192x192 tiles through both the PyTorch model and the fp16
TFLite (CPU, 2 threads) and reports PSNR + max abs diff + correlation.
Gate: PSNR ≥ 35 dB (target corr ≥ 0.999). Mirror of the x2plus gate.
"""

import numpy as np
import torch

import importlib.util
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
spec = importlib.util.spec_from_file_location(
    "export_onnx", os.path.join(os.path.dirname(__file__), "01_export_onnx.py")
)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

PTH = "/home/hameed/.cache/torch/hub/checkpoints/RealESRGAN_x4plus.pth"
TFLITE = "/tmp/x4plus_out/real-esrgan-x4plus-192_float16.tflite"
TILE = 192
N_TILES = 5


def psnr(a: np.ndarray, b: np.ndarray) -> float:
    mse = np.mean((a.astype(np.float64) - b.astype(np.float64)) ** 2)
    if mse == 0:
        return float("inf")
    return 10 * np.log10(1.0 / mse)


def main() -> None:
    sd = torch.load(PTH, map_location="cpu", weights_only=True)
    sd = sd.get("params_ema", sd.get("params", sd))
    model = mod.RRDBNetX4()
    model.load_state_dict(sd, strict=True)
    model.eval()

    from ai_edge_litert.interpreter import Interpreter

    interp = Interpreter(model_path=TFLITE, num_threads=2)
    interp.allocate_tensors()
    inp_d = interp.get_input_details()[0]
    out_d = interp.get_output_details()[0]
    print(f"tflite input: {inp_d['shape']} {inp_d['dtype']}, output: {out_d['shape']} {out_d['dtype']}")
    assert list(inp_d["shape"]) == [1, TILE, TILE, 3], inp_d["shape"]
    assert list(out_d["shape"]) == [1, TILE * 4, TILE * 4, 3], out_d["shape"]

    rng = np.random.default_rng(1234)
    worst_psnr = float("inf")
    for i in range(N_TILES):
        x = rng.random((1, 3, TILE, TILE), dtype=np.float32)
        with torch.no_grad():
            ref = model(torch.from_numpy(x)).numpy()[0]  # CHW
        interp.set_tensor(inp_d["index"], x.transpose(0, 2, 3, 1).copy())
        interp.invoke()
        got = interp.get_tensor(out_d["index"])[0].transpose(2, 0, 1)  # CHW
        p = psnr(got, ref)
        corr = np.corrcoef(got.ravel(), ref.ravel())[0, 1]
        maxdiff = np.abs(got - ref).max()
        worst_psnr = min(worst_psnr, p)
        print(f"tile {i}: PSNR {p:.2f} dB · corr {corr:.6f} · max|Δ| {maxdiff:.5f}")
        assert p >= 35.0, f"PSNR gate failed on tile {i}"

    print(f"GATE PASS: worst PSNR {worst_psnr:.2f} dB ≥ 35 dB")


if __name__ == "__main__":
    main()
