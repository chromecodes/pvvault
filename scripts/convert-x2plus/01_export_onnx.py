#!/usr/bin/env python
"""Phase 1 step 1: RealESRGAN_x2plus.pth -> ONNX (opset 17, static 192x192).

Run inside ~/onnx2tf-env:
    source ~/onnx2tf-env/bin/activate
    python scripts/convert-x2plus/01_export_onnx.py

Pure-torch RRDBNet definition (basicsr is not installed in the conversion
venv). Architecture keys verified against the state dict: 702 tensors,
conv_first 12->64 (pixel_unshuffle(2) front), 23 RRDBs (3 RDBs x conv1..conv5,
grow 32, residual 0.2), conv_body, nearest x2 upsample -> conv_up1 -> lrelu ->
x2 -> conv_up2 -> lrelu -> conv_hr -> lrelu -> conv_last.
"""

import sys

import torch
import torch.nn as nn
import torch.nn.functional as F

PTH = "/home/hameed/.cache/torch/hub/checkpoints/RealESRGAN_x2plus.pth"
ONNX_OUT = "/tmp/real-esrgan-x2plus-192.onnx"
TILE = 192


class ResidualDenseBlock(nn.Module):
    def __init__(self, num_feat: int = 64, num_grow_ch: int = 32):
        super().__init__()
        self.conv1 = nn.Conv2d(num_feat, num_grow_ch, 3, 1, 1)
        self.conv2 = nn.Conv2d(num_feat + num_grow_ch, num_grow_ch, 3, 1, 1)
        self.conv3 = nn.Conv2d(num_feat + num_grow_ch * 2, num_grow_ch, 3, 1, 1)
        self.conv4 = nn.Conv2d(num_feat + num_grow_ch * 3, num_grow_ch, 3, 1, 1)
        self.conv5 = nn.Conv2d(num_feat + num_grow_ch * 4, num_feat, 3, 1, 1)
        self.lrelu = nn.LeakyReLU(negative_slope=0.2, inplace=True)

    def forward(self, x):
        x1 = self.lrelu(self.conv1(x))
        x2 = self.lrelu(self.conv2(torch.cat((x, x1), 1)))
        x3 = self.lrelu(self.conv3(torch.cat((x, x1, x2), 1)))
        x4 = self.lrelu(self.conv4(torch.cat((x, x1, x2, x3), 1)))
        x5 = self.conv5(torch.cat((x, x1, x2, x3, x4), 1))
        return x5 * 0.2 + x


class RRDB(nn.Module):
    def __init__(self, num_feat: int, num_grow_ch: int = 32):
        super().__init__()
        self.rdb1 = ResidualDenseBlock(num_feat, num_grow_ch)
        self.rdb2 = ResidualDenseBlock(num_feat, num_grow_ch)
        self.rdb3 = ResidualDenseBlock(num_feat, num_grow_ch)

    def forward(self, x):
        out = self.rdb1(x)
        out = self.rdb2(out)
        out = self.rdb3(out)
        return out * 0.2 + x


class RRDBNetX2(nn.Module):
    """RealESRGAN_x2plus: scale=2 via pixel_unshuffle(2) + two nearest x2 ups."""

    def __init__(self, num_in_ch: int = 3, num_out_ch: int = 3, scale: int = 2,
                 num_feat: int = 64, num_block: int = 23, num_grow_ch: int = 32):
        super().__init__()
        self.scale = scale
        if scale == 2:
            num_in_ch = num_in_ch * 4
        elif scale == 1:
            num_in_ch = num_in_ch * 16
        self.conv_first = nn.Conv2d(num_in_ch, num_feat, 3, 1, 1)
        self.body = nn.Sequential(*[RRDB(num_feat, num_grow_ch) for _ in range(num_block)])
        self.conv_body = nn.Conv2d(num_feat, num_feat, 3, 1, 1)
        self.conv_up1 = nn.Conv2d(num_feat, num_feat, 3, 1, 1)
        self.conv_up2 = nn.Conv2d(num_feat, num_feat, 3, 1, 1)
        self.conv_hr = nn.Conv2d(num_feat, num_feat, 3, 1, 1)
        self.conv_last = nn.Conv2d(num_feat, num_out_ch, 3, 1, 1)
        self.lrelu = nn.LeakyReLU(negative_slope=0.2, inplace=True)

    def forward(self, x):
        if self.scale == 2:
            feat = F.pixel_unshuffle(x, 2)
        elif self.scale == 1:
            feat = F.pixel_unshuffle(x, 4)
        else:
            feat = x
        feat = self.conv_first(feat)
        body_feat = self.conv_body(self.body(feat))
        feat = feat + body_feat
        feat = self.lrelu(self.conv_up1(F.interpolate(feat, scale_factor=2, mode="nearest")))
        feat = self.lrelu(self.conv_up2(F.interpolate(feat, scale_factor=2, mode="nearest")))
        out = self.conv_last(self.lrelu(self.conv_hr(feat)))
        return out


def main() -> None:
    sd = torch.load(PTH, map_location="cpu", weights_only=True)
    if "params_ema" in sd:
        sd = sd["params_ema"]
    elif "params" in sd:
        sd = sd["params"]

    model = RRDBNetX2()
    missing, unexpected = model.load_state_dict(sd, strict=True), None
    model.eval()
    n_params = sum(p.numel() for p in model.parameters())
    print(f"state dict loaded strict=True; params: {n_params / 1e6:.2f}M")

    dummy = torch.rand(1, 3, TILE, TILE)
    with torch.no_grad():
        ref = model(dummy)
    assert ref.shape == (1, 3, TILE * 2, TILE * 2), ref.shape
    assert 0.0 <= float(ref.min()) and float(ref.max()) <= 1.0
    print(f"torch reference output {tuple(ref.shape)} range [{ref.min():.4f}, {ref.max():.4f}]")

    torch.onnx.export(
        model,
        (dummy,),
        ONNX_OUT,
        opset_version=17,
        input_names=["input"],
        output_names=["output"],
        dynamic_axes=None,  # static 192x192 — tiling happens in TS
        do_constant_folding=True,
        dynamo=False,  # legacy TorchScript exporter — the graph shape onnx2tf 1.28.8 parses
    )
    print(f"exported {ONNX_OUT}")

    # Round-trip check with onnxruntime if present.
    try:
        import onnxruntime as ort

        sess = ort.InferenceSession(ONNX_OUT, providers=["CPUExecutionProvider"])
        out = sess.run(None, {"input": dummy.numpy()})[0]
        diff = (torch.from_numpy(out) - ref).abs().max().item()
        print(f"onnxruntime max abs diff vs torch: {diff:.6f}")
        if diff > 1e-3:
            print("WARNING: diff above 1e-3", file=sys.stderr)
    except ImportError:
        print("onnxruntime not installed; skipping round-trip check")


if __name__ == "__main__":
    main()
