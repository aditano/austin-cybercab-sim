#!/usr/bin/env python3
"""Offline-bake live-oak LODs / impostors for the Congress sidewalks.

Poly Haven photogrammetry oaks are tens to hundreds of MB and do not ship.
This script authors a dense procedural live-oak source, then writes three
meshopt-free GLBs under public/models/props/:

  live-oak-high.glb      dense trunk + leaf cards  (near, High/Ultra)
  live-oak-mid.glb       medium crown             (Medium / mid-range)
  live-oak-impostor.glb  crossed billboard cards  (far / Low fallback geo)

Runtime applies Poly Haven bark + Tree Small 02 leaf atlas (CC0).
Size budget: high < 120 KB, mid < 60 KB, impostor < 20 KB.
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "public" / "models" / "props"

# Soft ceilings enforced after write (bytes).
BUDGET = {
    "live-oak-high.glb": 120_000,
    "live-oak-mid.glb": 60_000,
    "live-oak-impostor.glb": 20_000,
}


def seeded(n: float) -> float:
    x = math.sin(n * 127.1 + 311.7) * 43758.5453123
    return x - math.floor(x)


def normalize(v):
    length = math.sqrt(sum(c * c for c in v)) or 1.0
    return tuple(c / length for c in v)


def add(a, b):
    return tuple(a[i] + b[i] for i in range(3))


def sub(a, b):
    return tuple(a[i] - b[i] for i in range(3))


def cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def mul(v, s):
    return tuple(c * s for c in v)


def rotate_yxz(v, pitch, yaw):
    """Apply Euler YXZ (yaw around Y, then pitch around X) to a +Y vector."""
    x, y, z = v
    # pitch about X
    cy, sy = math.cos(pitch), math.sin(pitch)
    y, z = y * cy - z * sy, y * sy + z * cy
    # yaw about Y
    cy, sy = math.cos(yaw), math.sin(yaw)
    x, z = x * cy + z * sy, -x * sy + z * cy
    return (x, y, z)


class Mesh:
    def __init__(self, name: str):
        self.name = name
        self.positions: list[tuple[float, float, float]] = []
        self.normals: list[tuple[float, float, float]] = []
        self.uvs: list[tuple[float, float]] = []
        self.indices: list[int] = []

    def face(self, a, b, c, na=None, nb=None, nc=None, uva=(0, 0), uvb=(1, 0), uvc=(0, 1)):
        n = normalize(cross(sub(b, a), sub(c, a)))
        start = len(self.positions)
        for p, nn, uv in ((a, na or n, uva), (b, nb or n, uvb), (c, nc or n, uvc)):
            self.positions.append(p)
            self.normals.append(nn)
            self.uvs.append(uv)
        self.indices.extend((start, start + 1, start + 2))

    def quad(self, a, b, c, d, u0=0.0, v0=0.0, u1=1.0, v1=1.0, normal=None):
        n = normal or normalize(cross(sub(b, a), sub(d, a)))
        self.face(a, b, c, n, n, n, (u0, v0), (u1, v0), (u1, v1))
        self.face(a, c, d, n, n, n, (u0, v0), (u1, v1), (u0, v1))

    def cylinder(self, r0, r1, height, y0, segments, yaw=0.0, pitch=0.0, origin=(0.0, 0.0, 0.0)):
        rings = []
        for t, r in ((0.0, r0), (1.0, r1)):
            y = height * t
            ring = []
            for i in range(segments):
                a = i / segments * math.tau
                local = (math.cos(a) * r, y, math.sin(a) * r)
                world = add(origin, rotate_yxz(local, pitch, yaw))
                ring.append(world)
            rings.append(ring)
        bottom, top = rings
        for i in range(segments):
            j = (i + 1) % segments
            self.quad(bottom[i], bottom[j], top[j], top[i])


def bark_mesh(limbs: int, segments: int) -> Mesh:
    mesh = Mesh("bark")
    mesh.cylinder(0.72, 0.42, 2.2, 0.0, segments, origin=(0.0, 0.0, 0.0))
    # Shift trunk so base sits on y=0 after cylinder from origin
    # cylinder already starts at y=0 along local +Y.
    specs = [
        (0.30, 1.12, 1.75, 3.6, 0.24, 0.07),
        (1.45, 1.02, 1.90, 4.0, 0.26, 0.08),
        (2.65, 1.18, 1.65, 3.5, 0.22, 0.07),
        (3.90, 1.08, 1.95, 3.8, 0.23, 0.07),
        (5.15, 1.22, 1.60, 3.3, 0.20, 0.06),
        (0.95, 0.72, 2.35, 2.4, 0.12, 0.045),
        (4.40, 0.85, 2.55, 2.2, 0.11, 0.04),
        (2.10, 0.55, 2.80, 1.8, 0.09, 0.035),
        (3.30, 0.95, 2.10, 2.8, 0.14, 0.05),
        (0.55, 1.35, 1.40, 2.6, 0.16, 0.055),
    ]
    for i, (yaw, pitch, y, length, r0, r1) in enumerate(specs[:limbs]):
        segs = max(4, segments - 1)
        mesh.cylinder(r0, r1, length, 0.0, segs, yaw=yaw, pitch=pitch, origin=(0.0, y, 0.0))
        # Twig near tip for high LOD.
        if limbs >= 8 and i < 6:
            tip = add((0.0, y, 0.0), rotate_yxz((0.0, length * 0.85, 0.0), pitch, yaw))
            mesh.cylinder(r1 * 0.85, r1 * 0.35, length * 0.45, 0.0, 4, yaw=yaw + 0.4, pitch=pitch - 0.35, origin=tip)
    # Lift trunk so the wide base rests on the ground (cylinder from 0..2.2).
    # Already grounded.
    return mesh


def leaf_card(mesh: Mesh, cx, cy, cz, w, h, yaw, pitch, roll, u0, v0, span=0.55):
    hw, hh = w * 0.5, h * 0.5
    corners = [(-hw, -hh, 0.0), (hw, -hh, 0.0), (hw, hh, 0.0), (-hw, hh, 0.0)]
    # roll about Z, pitch about X, yaw about Y
    def xform(p):
        x, y, z = p
        cr, sr = math.cos(roll), math.sin(roll)
        x, y = x * cr - y * sr, x * sr + y * cr
        return add((cx, cy, cz), rotate_yxz((x, y, z), pitch, yaw))

    a, b, c, d = (xform(p) for p in corners)
    u1, v1 = u0 + span, v0 + span
    mesh.quad(a, b, c, d, u0, v0, u1, v1)


def crown_mesh(cards: int, atlas_span=0.55) -> Mesh:
    mesh = Mesh("leaves")
    for i in range(cards):
        ang = seeded(i * 19) * math.tau
        rad = seeded(i * 7) ** 0.62 * 2.9
        lift = math.sqrt(max(0.0, 1.0 - (rad / 3.7) ** 2))
        y = 3.55 + lift * 1.55 - (rad / 2.9) ** 1.35 * 0.45
        w = 1.35 + seeded(i * 3) * 1.15
        h = 0.95 + seeded(i * 5) * 0.85
        u0 = seeded(i * 11) * 0.42
        v0 = seeded(i * 13) * 0.42
        pitch = (seeded(i * 17) - 0.5) * 0.85
        roll = (seeded(i * 29) - 0.5) * 0.35
        leaf_card(
            mesh,
            math.cos(ang) * rad,
            y,
            math.sin(ang) * rad * 0.9,
            w,
            h,
            ang + seeded(i * 23) * math.pi,
            pitch,
            roll,
            u0,
            v0,
            atlas_span,
        )
    return mesh


def impostor_mesh() -> tuple[Mesh, Mesh]:
    bark = Mesh("bark")
    bark.cylinder(0.55, 0.32, 3.4, 0.0, 5, origin=(0.0, 0.0, 0.0))
    leaves = Mesh("leaves")
    # Two large crossed cards + one flatter top card.
    for i, (yaw, w, h, y) in enumerate((
        (0.0, 5.6, 4.2, 4.6),
        (math.pi / 2, 5.4, 4.0, 4.5),
        (math.pi / 4, 4.8, 3.2, 5.4),
    )):
        u0 = seeded(i * 11) * 0.3
        v0 = seeded(i * 13) * 0.3
        leaf_card(leaves, 0.0, y, 0.0, w, h, yaw, 0.15, 0.0, u0, v0, 0.68)
    return bark, leaves


def pack(meshes: list[Mesh], generator: str) -> bytes:
    blob = bytearray()
    accessors = []
    buffer_views = []
    gltf_meshes = []
    nodes = []
    used = []

    def view(data: bytes, target: int):
        while len(blob) % 4:
            blob.append(0)
        offset = len(blob)
        blob.extend(data)
        buffer_views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(data), "target": target})
        return len(buffer_views) - 1

    def accessor(view_index, count, type_, component, mins=None, maxs=None):
        entry = {"bufferView": view_index, "componentType": component, "count": count, "type": type_}
        if mins is not None:
            entry["min"] = mins
            entry["max"] = maxs
        accessors.append(entry)
        return len(accessors) - 1

    materials = [
        {
            "name": "bark",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.45, 0.34, 0.24, 1],
                "metallicFactor": 0.0,
                "roughnessFactor": 0.86,
            },
        },
        {
            "name": "leaves",
            "alphaMode": "MASK",
            "alphaCutoff": 0.42,
            "doubleSided": True,
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.32, 0.4, 0.34, 1],
                "metallicFactor": 0.0,
                "roughnessFactor": 0.92,
            },
        },
    ]
    mat_index = {"bark": 0, "leaves": 1}

    for mesh in meshes:
        pos = b"".join(struct.pack("<3f", *p) for p in mesh.positions)
        nor = b"".join(struct.pack("<3f", *n) for n in mesh.normals)
        uvs = b"".join(struct.pack("<2f", *uv) for uv in mesh.uvs)
        if len(mesh.positions) > 65535:
            raise SystemExit(f"{mesh.name} has too many verts for uint16 indices")
        idx = b"".join(struct.pack("<H", i) for i in mesh.indices)
        xs = [p[0] for p in mesh.positions]
        ys = [p[1] for p in mesh.positions]
        zs = [p[2] for p in mesh.positions]
        pos_acc = accessor(
            view(pos, 34962),
            len(mesh.positions),
            "VEC3",
            5126,
            [min(xs), min(ys), min(zs)],
            [max(xs), max(ys), max(zs)],
        )
        nor_acc = accessor(view(nor, 34962), len(mesh.normals), "VEC3", 5126)
        uv_acc = accessor(view(uvs, 34962), len(mesh.uvs), "VEC2", 5126)
        idx_acc = accessor(view(idx, 34963), len(mesh.indices), "SCALAR", 5123)
        gltf_meshes.append(
            {
                "name": mesh.name,
                "primitives": [
                    {
                        "attributes": {"POSITION": pos_acc, "NORMAL": nor_acc, "TEXCOORD_0": uv_acc},
                        "indices": idx_acc,
                        "material": mat_index[mesh.name],
                    }
                ],
            }
        )
        nodes.append({"name": mesh.name, "mesh": len(gltf_meshes) - 1})
        used.append(len(nodes) - 1)

    gltf = {
        "asset": {"version": "2.0", "generator": generator},
        "scene": 0,
        "scenes": [{"nodes": used}],
        "nodes": nodes,
        "meshes": gltf_meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(blob)}],
    }
    js = json.dumps(gltf, separators=(",", ":")).encode()
    while len(js) % 4:
        js += b" "
    while len(blob) % 4:
        blob.append(0)
    out = bytearray()
    out += struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(blob))
    out += struct.pack("<I4s", len(js), b"JSON") + js
    out += struct.pack("<I4s", len(blob), b"BIN\0") + blob
    return bytes(out)


def write(name: str, meshes: list[Mesh]):
    OUT.mkdir(parents=True, exist_ok=True)
    data = pack(meshes, "tools/bake_oak.py")
    path = OUT / name
    path.write_bytes(data)
    budget = BUDGET[name]
    status = "ok" if len(data) <= budget else "OVER"
    print(f"{name}  {len(data):6d} B  budget {budget}  [{status}]")
    if len(data) > budget:
        raise SystemExit(f"{name} exceeds size budget ({len(data)} > {budget})")
    return len(data)


def main():
    # Dense source authored here; LODs are explicit reductions of that crown.
    write("live-oak-high.glb", [bark_mesh(limbs=10, segments=7), crown_mesh(48)])
    write("live-oak-mid.glb", [bark_mesh(limbs=6, segments=5), crown_mesh(28)])
    bark, leaves = impostor_mesh()
    write("live-oak-impostor.glb", [bark, leaves])


if __name__ == "__main__":
    main()
