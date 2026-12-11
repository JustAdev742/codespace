"""``apex backend``: measure which backend each application should use on this machine."""

from __future__ import annotations

import json
from pathlib import Path

from .. import backends, evidence
from .common import machine_label, results_dir, state_dir


def cmd_video(args) -> int:
    out = results_dir(args, "backend-video")
    codecs = tuple(c.strip() for c in args.codecs.split(",") if c.strip())
    bad = [c for c in codecs if c not in backends.ENCODERS]
    if bad:
        print(f"Unknown codec(s): {', '.join(bad)}; choose from {', '.join(backends.ENCODERS)}")
        return 2
    print(f"Encoding the same frames with every {'/'.join(codecs)} encoder FFmpeg offers at {args.mbps:g} Mb/s, then "
          "decoding with each hardware path. Nothing on the system is changed.")
    sw = backends.video_sweep(args.ffmpeg, out, codecs, Path(args.input) if args.input else None, args.mbps,
                              args.frames, not args.no_quality)
    (out / "video.json").write_text(json.dumps(sw, indent=2))
    md = backends.video_markdown(sw, machine_label())
    (out / "video.md").write_text(md, encoding="utf-8")
    print("\n" + md)
    sd = state_dir(args)
    for codec, b in sw["best"].items():
        backends.record(sd, "video", codec, b, machine_label())
    evidence.ledger_append(sd, "backend-video", out / "video.json",
                           {c: (b.get("fastest_hardware_encoder") or b.get("fastest_encoder") or {}).get("encoder")
                            for c, b in sw["best"].items()})
    if not args.keep:
        for f in out.glob("enc-*.mkv"):
            f.unlink()
        (out / "source.nut").unlink(missing_ok=True)
    print(f"\nResults: {out}")
    return 0


def cmd_blender(args) -> int:
    out = results_dir(args, "backend-blender")
    devices = tuple(d.strip().upper() for d in args.devices.split(",")) if args.devices else backends.BLENDER_DEVICES
    print(f"Rendering {Path(args.scene).name} with {', '.join(devices)} ({args.reps} runs each). Blender reports which "
          "device really rendered; a device that fell back to the CPU is not counted.")
    sw = backends.blender_sweep(args.blender, Path(args.scene), out, devices, args.reps, args.frame, args.samples)
    (out / "blender.json").write_text(json.dumps(sw, indent=2))
    md = backends.blender_markdown(sw, machine_label())
    (out / "blender.md").write_text(md, encoding="utf-8")
    print("\n" + md)
    sd = state_dir(args)
    if sw["best"]:
        backends.record(sd, "blender", str(Path(args.scene).resolve()), sw, machine_label())
    evidence.ledger_append(sd, "backend-blender", out / "blender.json", {"scene": Path(args.scene).name,
                                                                         "best": sw["best"]})
    print(f"\nResults: {out}")
    return 0 if sw["best"] else 1


def cmd_profiles(args) -> int:
    profs = backends.launch_profiles(state_dir(args))
    if not profs:
        print("No measured backends yet: run `apex backend video`, `apex backend blender` or `apex ai sweep`.")
        return 1
    print("Launch profiles from measured results on this machine:\n")
    for p in profs:
        print(f"{p['app']} - {p['for']}  (measured: {p['measured']})\n    {p['command']}\n")
    if args.json:
        Path(args.json).write_text(json.dumps(profs, indent=2))
    return 0


def register(sub) -> None:
    s = sub.add_parser("backend", help="measure the fastest backend per application (video, Blender) and "
                                       "print launch profiles")
    a = s.add_subparsers(dest="backend_cmd", required=True)
    p = a.add_parser("video", help="FFmpeg: every H.264/HEVC/AV1 encoder and hardware decoder, speed and quality")
    p.add_argument("--ffmpeg", default="ffmpeg", help="path to ffmpeg.exe")
    p.add_argument("--input", help="your own clip (default: synthetic 1080p60 frames)")
    p.add_argument("--codecs", default="h264,hevc,av1")
    p.add_argument("--mbps", type=float, default=8.0, help="bitrate every encoder targets")
    p.add_argument("--frames", type=int, default=300, help="synthetic source length")
    p.add_argument("--no-quality", action="store_true", help="skip the SSIM pass")
    p.add_argument("--keep", action="store_true", help="keep the encoded files")
    p.add_argument("--out")
    p.set_defaults(fn=cmd_video)
    p = a.add_parser("blender", help="Cycles: OPTIX / CUDA / HIP / CPU / hybrid render time for a scene")
    p.add_argument("--blender", default="blender", help="path to blender.exe")
    p.add_argument("--scene", required=True, help=".blend file")
    p.add_argument("--devices", help=f"comma list (default: {','.join(backends.BLENDER_DEVICES)})")
    p.add_argument("--reps", type=int, default=2)
    p.add_argument("--frame", type=int, default=1)
    p.add_argument("--samples", type=int, help="override the scene's sample count (shorter runs)")
    p.add_argument("--out")
    p.set_defaults(fn=cmd_blender)
    p = a.add_parser("profiles", help="command lines for each app, from measured winners")
    p.add_argument("--json", help="also write them to this file")
    p.set_defaults(fn=cmd_profiles)
