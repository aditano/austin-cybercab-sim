#!/usr/bin/env python3
"""Author mid-poly traffic cars with LODs and dark interiors.

Nose is +Z (matches Kenney / tools/traffic_cars.py). Each GLB has lod0 (near)
and lod1 (far) groups. Body mesh is named `body` for runtime paint recolor.
Original to this repo; meshopt-compressed after generation.
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "public" / "models" / "cars"


def normalize(v):
    length = math.sqrt(sum(c * c for c in v)) or 1.0
    return tuple(c / length for c in v)


def add(a, b):
    return tuple(a[i] + b[i] for i in range(3))


def sub(a, b):
    return tuple(a[i] - b[i] for i in range(3))


def lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(len(a)))


def cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


class Mesh:
    def __init__(self, name, origin=(0.0, 0.0, 0.0)):
        self.name = name
        self.origin = origin
        self.positions = []
        self.normals = []
        self.indices = []

    def face(self, a, b, c):
        n = normalize(cross(sub(b, a), sub(c, a)))
        start = len(self.positions)
        for p in (a, b, c):
            self.positions.append(p)
            self.normals.append(n)
        self.indices.extend((start, start + 1, start + 2))

    def quad(self, a, b, c, d):
        self.face(a, b, c)
        self.face(a, c, d)

    def box(self, cx, cy, cz, sx, sy, sz):
        hx, hy, hz = sx / 2, sy / 2, sz / 2
        p = [
            (cx - hx, cy - hy, cz - hz),
            (cx + hx, cy - hy, cz - hz),
            (cx + hx, cy + hy, cz - hz),
            (cx - hx, cy + hy, cz - hz),
            (cx - hx, cy - hy, cz + hz),
            (cx + hx, cy - hy, cz + hz),
            (cx + hx, cy + hy, cz + hz),
            (cx - hx, cy + hy, cz + hz),
        ]
        self.quad(p[0], p[1], p[2], p[3])
        self.quad(p[5], p[4], p[7], p[6])
        self.quad(p[4], p[0], p[3], p[7])
        self.quad(p[1], p[5], p[6], p[2])
        self.quad(p[3], p[2], p[6], p[7])
        self.quad(p[4], p[5], p[1], p[0])

    def loft(self, sections, bevel=0.07, subdiv=2):
        dense = []
        for i in range(len(sections) - 1):
            a, b = sections[i], sections[i + 1]
            steps = subdiv if i < len(sections) - 2 else subdiv
            for s in range(steps):
                t = s / steps
                dense.append(tuple(a[k] + (b[k] - a[k]) * t for k in range(4)))
        dense.append(sections[-1])
        rings = []
        for z, y0, y1, hx in dense:
            span = max(0.04, y1 - y0)
            chamfer = min(bevel, hx * 0.28, span * 0.22)
            rings.append([
                (-hx + chamfer, y0, z),
                (hx - chamfer, y0, z),
                (hx, y0 + chamfer, z),
                (hx, y1 - chamfer, z),
                (hx - chamfer, y1, z),
                (-hx + chamfer, y1, z),
                (-hx, y1 - chamfer, z),
                (-hx, y0 + chamfer, z),
            ])
        for i in range(len(rings) - 1):
            a, b = rings[i], rings[i + 1]
            count = len(a)
            for k in range(count):
                j = (k + 1) % count
                self.quad(a[k], b[k], b[j], a[j])
        self._cap(rings[-1], (0.0, 0.0, 1.0))
        self._cap(rings[0], (0.0, 0.0, -1.0))

    def _cap(self, ring, outward):
        a, b, c = ring[0], ring[1], ring[2]
        normal = normalize(cross(sub(b, a), sub(c, a)))
        if sum(normal[i] * outward[i] for i in range(3)) < 0:
            ring = list(reversed(ring))
        for k in range(1, len(ring) - 1):
            self.face(ring[0], ring[k], ring[k + 1])

    def smooth(self, tol=1e-3):
        buckets = {}
        for index, position in enumerate(self.positions):
            key = tuple(round(component / tol) for component in position)
            buckets.setdefault(key, []).append(index)
        for indices in buckets.values():
            total = (0.0, 0.0, 0.0)
            for index in indices:
                total = add(total, self.normals[index])
            averaged = normalize(total)
            for index in indices:
                self.normals[index] = averaged

    def cylinder_x(self, cx, cy, cz, radius, length, segments=16):
        rings = []
        for x in (cx - length / 2, cx + length / 2):
            ring = []
            for i in range(segments):
                a = i / segments * math.tau
                ring.append((x, cy + math.cos(a) * radius, cz + math.sin(a) * radius))
            rings.append(ring)
        a, b = rings
        for i in range(segments):
            j = (i + 1) % segments
            self.quad(a[i], a[j], b[j], b[i])
        for i in range(1, segments - 1):
            self.face(a[0], a[i + 1], a[i])
            self.face(b[0], b[i], b[i + 1])

    def torus_x(self, radius, tube, segments=20, tube_seg=8):
        for i in range(segments):
            a0 = i / segments * math.tau
            a1 = (i + 1) / segments * math.tau
            for j in range(tube_seg):
                b0 = j / tube_seg * math.tau
                b1 = (j + 1) / tube_seg * math.tau
                def pt(a, b):
                    return (
                        math.sin(b) * tube,
                        (radius + math.cos(b) * tube) * math.cos(a),
                        (radius + math.cos(b) * tube) * math.sin(a),
                    )
                self.quad(pt(a0, b0), pt(a1, b0), pt(a1, b1), pt(a0, b1))


def wheel_nodes(z_front, z_rear, radius, half_track, segments=28, detail=True):
    nodes = []
    for x in (-half_track, half_track):
        for z in (z_rear, z_front):
            tire = Mesh("wheel", (x, radius, z))
            if detail:
                tire.torus_x(radius * 0.72, radius * 0.28, segments, 10)
            else:
                tire.cylinder_x(0, 0, 0, radius, 0.2, max(12, segments // 2))
            rim = Mesh("wheel-rim", (x, radius, z))
            rim.cylinder_x(0, 0, 0, radius * 0.52, 0.18 if detail else 0.22, 14 if detail else 10)
            if detail:
                hub = Mesh("wheel-rim", (x, radius, z))
                hub.cylinder_x(0, 0, 0, radius * 0.18, 0.2, 10)
                nodes.extend((tire, rim, hub))
            else:
                nodes.extend((tire, rim))
    return nodes


def mirrors(body, z, y, hx):
    body.box(hx + 0.07, y, z, 0.14, 0.07, 0.2)
    body.box(-(hx + 0.07), y, z, 0.14, 0.07, 0.2)


def bumpers(trim, z_front, z_rear, y, hx, depth=0.12):
    trim.box(0, y, z_front, hx * 1.85, 0.1, depth)
    trim.box(0, y, z_rear, hx * 1.85, 0.1, depth)


def dark_interior(z0, z1, y_floor, y_dash, hx, seats=2):
    floor = Mesh("interior")
    floor.box(0, y_floor, (z0 + z1) * 0.5, hx * 1.55, 0.04, abs(z1 - z0) * 0.92)
    dash = Mesh("interior")
    dash.box(0, y_dash, z1 - 0.12, hx * 1.45, 0.22, 0.18)
    dash.box(0.28, y_dash + 0.14, z1 - 0.05, 0.28, 0.08, 0.08)
    seat = Mesh("seat")
    span = abs(z1 - z0)
    if seats >= 2:
        seat.box(-hx * 0.42, y_floor + 0.22, z1 - span * 0.38, 0.42, 0.18, 0.42)
        seat.box(-hx * 0.42, y_floor + 0.42, z1 - span * 0.52, 0.42, 0.42, 0.12)
        seat.box(hx * 0.42, y_floor + 0.22, z1 - span * 0.38, 0.42, 0.18, 0.42)
        seat.box(hx * 0.42, y_floor + 0.42, z1 - span * 0.52, 0.42, 0.42, 0.12)
    if seats >= 4:
        seat.box(-hx * 0.42, y_floor + 0.22, z0 + span * 0.28, 0.42, 0.16, 0.38)
        seat.box(-hx * 0.42, y_floor + 0.4, z0 + span * 0.16, 0.42, 0.38, 0.1)
        seat.box(hx * 0.42, y_floor + 0.22, z0 + span * 0.28, 0.42, 0.16, 0.38)
        seat.box(hx * 0.42, y_floor + 0.4, z0 + span * 0.16, 0.42, 0.38, 0.1)
    wheel = Mesh("interior")
    wheel.box(0.28, y_dash + 0.02, z1 - 0.28, 0.04, 0.28, 0.04)
    wheel.cylinder_x(0.28, y_dash + 0.18, z1 - 0.42, 0.14, 0.03, 12)
    return [floor, dash, seat, wheel]


def lamps_pair(name, y, z, hx, w=0.36, h=0.12, d=0.05):
    lamps = Mesh(name)
    lamps.box(hx * 0.62, y, z, w, h, d)
    lamps.box(-(hx * 0.62), y, z, w, h, d)
    return lamps


MATERIALS = {
    "body": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.72, 0.74, 0.76, 1],
            "metallicFactor": 0.68,
            "roughnessFactor": 0.26,
        },
        "extensions": {
            "KHR_materials_clearcoat": {
                "clearcoatFactor": 0.9,
                "clearcoatRoughnessFactor": 0.12,
            }
        },
    },
    "glass": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.08, 0.1, 0.12, 0.72],
            "metallicFactor": 0.35,
            "roughnessFactor": 0.05,
        },
        "alphaMode": "BLEND",
        "doubleSided": True,
    },
    "interior": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.06, 0.06, 0.07, 1],
            "metallicFactor": 0.05,
            "roughnessFactor": 0.88,
        }
    },
    "seat": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.09, 0.09, 0.1, 1],
            "metallicFactor": 0.0,
            "roughnessFactor": 0.92,
        }
    },
    "trim": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.12, 0.12, 0.13, 1],
            "metallicFactor": 0.55,
            "roughnessFactor": 0.4,
        }
    },
    "wheel": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.04, 0.04, 0.04, 1],
            "metallicFactor": 0.0,
            "roughnessFactor": 0.94,
        }
    },
    "wheel-rim": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.7, 0.72, 0.74, 1],
            "metallicFactor": 0.92,
            "roughnessFactor": 0.2,
        }
    },
    "headlamp": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [1, 0.97, 0.9, 1],
            "metallicFactor": 0.05,
            "roughnessFactor": 0.18,
        },
        "emissiveFactor": [1.0, 0.95, 0.82],
    },
    "taillight": {
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.45, 0.02, 0.015, 1],
            "metallicFactor": 0.05,
            "roughnessFactor": 0.28,
        },
        "emissiveFactor": [0.85, 0.04, 0.02],
    },
}


def pack(nodes_by_lod: dict[str, list[Mesh]]):
    blob = bytearray()
    accessors = []
    buffer_views = []
    gltf_meshes = []
    nodes = []
    used_roots = []
    mat_index = {}
    materials = []

    def view(data, target):
        while len(blob) % 4:
            blob.append(0)
        offset = len(blob)
        blob.extend(data)
        buffer_views.append(
            {"buffer": 0, "byteOffset": offset, "byteLength": len(data), "target": target}
        )
        return len(buffer_views) - 1

    def accessor(view_index, count, type_, component, mins=None, maxs=None):
        entry = {
            "bufferView": view_index,
            "componentType": component,
            "count": count,
            "type": type_,
        }
        if mins is not None:
            entry["min"] = mins
            entry["max"] = maxs
        accessors.append(entry)
        return len(accessors) - 1

    def add_mesh(mesh: Mesh):
        if mesh.name not in mat_index:
            mat_index[mesh.name] = len(materials)
            materials.append({"name": mesh.name, **MATERIALS[mesh.name]})
        if mesh.name in ("body", "glass"):
            mesh.smooth()
        pos = b"".join(struct.pack("<3f", *p) for p in mesh.positions)
        nor = b"".join(struct.pack("<3f", *n) for n in mesh.normals)
        # Prefer uint16; fall back to uint32 if needed.
        if len(mesh.positions) > 65535:
            idx = b"".join(struct.pack("<I", i) for i in mesh.indices)
            idx_comp = 5125
        else:
            idx = b"".join(struct.pack("<H", i) for i in mesh.indices)
            idx_comp = 5123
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
        idx_acc = accessor(view(idx, 34963), len(mesh.indices), "SCALAR", idx_comp)
        gltf_meshes.append(
            {
                "name": mesh.name,
                "primitives": [
                    {
                        "attributes": {"POSITION": pos_acc, "NORMAL": nor_acc},
                        "indices": idx_acc,
                        "material": mat_index[mesh.name],
                    }
                ],
            }
        )
        node = {"name": mesh.name, "mesh": len(gltf_meshes) - 1}
        if mesh.origin != (0.0, 0.0, 0.0):
            node["translation"] = list(mesh.origin)
        nodes.append(node)
        return len(nodes) - 1

    for lod_name, meshes in nodes_by_lod.items():
        child_ids = [add_mesh(mesh) for mesh in meshes]
        nodes.append({"name": lod_name, "children": child_ids})
        used_roots.append(len(nodes) - 1)

    gltf = {
        "asset": {"version": "2.0", "generator": "tools/traffic_cars_mid.py"},
        "extensionsUsed": ["KHR_materials_clearcoat"],
        "scene": 0,
        "scenes": [{"nodes": used_roots, "name": "traffic-mid"}],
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
    return out


def build_sedan(detail=True):
    subdiv = 3 if detail else 1
    body = Mesh("body")
    body.loft(
        [
            (-2.22, 0.32, 0.58, 0.72),
            (-2.02, 0.30, 0.82, 0.86),
            (-1.70, 0.52, 0.98, 0.84),
            (-1.38, 0.30, 1.08, 0.90),
            (-0.70, 0.30, 1.22, 0.90),
            (-0.15, 0.32, 1.42, 0.82),
            (0.55, 0.32, 1.38, 0.82),
            (1.05, 0.30, 1.05, 0.88),
            (1.40, 0.52, 0.90, 0.84),
            (1.78, 0.28, 0.74, 0.88),
            (2.12, 0.28, 0.58, 0.80),
            (2.28, 0.30, 0.48, 0.70),
        ],
        0.07,
        subdiv,
    )
    mirrors(body, 0.35, 0.92, 0.82)
    glass = Mesh("glass")
    glass.loft(
        [
            (-0.95, 0.82, 1.30, 0.72),
            (-0.25, 0.86, 1.38, 0.68),
            (0.45, 0.84, 1.32, 0.68),
            (0.95, 0.74, 1.05, 0.72),
        ],
        0.045,
        2 if detail else 1,
    )
    parts = [body, glass]
    if detail:
        trim = Mesh("trim")
        bumpers(trim, 2.26, -2.18, 0.38, 0.86)
        trim.box(0, 0.34, 0.1, 1.78, 0.06, 3.6)
        parts.append(trim)
        parts.extend(dark_interior(-0.85, 0.85, 0.34, 0.78, 0.78, seats=4))
    parts.extend(wheel_nodes(1.42, -1.42, 0.33, 0.86, 28 if detail else 14, detail))
    parts.append(lamps_pair("headlamp", 0.50, 2.24, 0.9))
    parts.append(lamps_pair("taillight", 0.58, -2.20, 0.9, 0.4, 0.12, 0.04))
    return parts


def build_suv(detail=True):
    subdiv = 3 if detail else 1
    body = Mesh("body")
    body.loft(
        [
            (-2.32, 0.36, 0.72, 0.80),
            (-2.05, 0.34, 1.35, 0.92),
            (-1.62, 0.58, 1.55, 0.90),
            (-1.15, 0.34, 1.68, 0.94),
            (-0.2, 0.36, 1.74, 0.92),
            (0.75, 0.36, 1.66, 0.90),
            (1.28, 0.58, 1.22, 0.88),
            (1.72, 0.34, 0.92, 0.92),
            (2.15, 0.34, 0.70, 0.86),
            (2.34, 0.36, 0.58, 0.76),
        ],
        0.075,
        subdiv,
    )
    mirrors(body, 0.55, 1.15, 0.90)
    glass = Mesh("glass")
    glass.loft(
        [
            (-1.35, 1.05, 1.58, 0.78),
            (0.05, 1.08, 1.64, 0.74),
            (1.05, 0.88, 1.22, 0.76),
        ],
        0.05,
        2 if detail else 1,
    )
    parts = [body, glass]
    if detail:
        trim = Mesh("trim")
        bumpers(trim, 2.32, -2.28, 0.42, 0.9)
        trim.box(0, 0.4, 0.05, 1.86, 0.08, 3.8)
        parts.append(trim)
        parts.extend(dark_interior(-1.05, 0.95, 0.4, 0.95, 0.82, seats=4))
    parts.extend(wheel_nodes(1.48, -1.48, 0.36, 0.92, 28 if detail else 14, detail))
    parts.append(lamps_pair("headlamp", 0.62, 2.30, 0.95, 0.4, 0.14))
    parts.append(lamps_pair("taillight", 0.82, -2.28, 0.95, 0.42, 0.16, 0.04))
    return parts


def build_hatch(detail=True):
    subdiv = 3 if detail else 1
    body = Mesh("body")
    body.loft(
        [
            (-1.92, 0.30, 0.62, 0.72),
            (-1.62, 0.28, 1.15, 0.84),
            (-1.22, 0.50, 1.28, 0.82),
            (-0.55, 0.28, 1.40, 0.86),
            (0.35, 0.28, 1.34, 0.82),
            (0.85, 0.50, 1.02, 0.80),
            (1.28, 0.26, 0.78, 0.84),
            (1.78, 0.26, 0.55, 0.78),
            (1.94, 0.28, 0.46, 0.68),
        ],
        0.06,
        subdiv,
    )
    mirrors(body, 0.25, 0.88, 0.80)
    glass = Mesh("glass")
    glass.loft(
        [
            (-1.15, 0.82, 1.24, 0.70),
            (0.05, 0.86, 1.30, 0.66),
            (0.75, 0.72, 1.02, 0.68),
        ],
        0.04,
        2 if detail else 1,
    )
    parts = [body, glass]
    if detail:
        trim = Mesh("trim")
        bumpers(trim, 1.92, -1.88, 0.36, 0.8)
        parts.append(trim)
        parts.extend(dark_interior(-0.9, 0.55, 0.32, 0.74, 0.74, seats=2))
    parts.extend(wheel_nodes(1.18, -1.18, 0.31, 0.82, 26 if detail else 12, detail))
    parts.append(lamps_pair("headlamp", 0.48, 1.90, 0.84, 0.32, 0.11, 0.04))
    parts.append(lamps_pair("taillight", 0.64, -1.90, 0.84, 0.34, 0.12, 0.04))
    return parts


def build_van(detail=True):
    subdiv = 3 if detail else 1
    body = Mesh("body")
    body.loft(
        [
            (-2.45, 0.34, 0.7, 0.82),
            (-2.15, 0.32, 1.55, 0.94),
            (-1.55, 0.55, 1.85, 0.96),
            (-0.4, 0.34, 1.95, 0.98),
            (0.9, 0.34, 1.9, 0.96),
            (1.55, 0.55, 1.35, 0.92),
            (2.05, 0.34, 0.85, 0.9),
            (2.35, 0.36, 0.62, 0.78),
        ],
        0.07,
        subdiv,
    )
    mirrors(body, 0.7, 1.2, 0.94)
    glass = Mesh("glass")
    glass.loft(
        [
            (-1.45, 1.15, 1.82, 0.82),
            (0.2, 1.18, 1.86, 0.8),
            (1.25, 0.95, 1.28, 0.78),
        ],
        0.05,
        2 if detail else 1,
    )
    parts = [body, glass]
    if detail:
        trim = Mesh("trim")
        bumpers(trim, 2.32, -2.4, 0.4, 0.92)
        parts.append(trim)
        parts.extend(dark_interior(-1.2, 1.0, 0.38, 1.05, 0.86, seats=4))
    parts.extend(wheel_nodes(1.55, -1.55, 0.35, 0.94, 26 if detail else 12, detail))
    parts.append(lamps_pair("headlamp", 0.6, 2.32, 0.95, 0.38, 0.13))
    parts.append(lamps_pair("taillight", 0.9, -2.4, 0.95, 0.4, 0.18, 0.04))
    return parts


def build_pickup(detail=True):
    subdiv = 3 if detail else 1
    body = Mesh("body")
    body.loft(
        [
            (-2.55, 0.34, 0.68, 0.84),
            (-2.2, 0.32, 1.2, 0.96),
            (-1.55, 0.55, 1.55, 0.94),
            (-0.7, 0.34, 1.62, 0.96),
            (0.15, 0.34, 1.55, 0.94),
            (0.55, 0.55, 1.15, 0.9),
            (0.95, 0.34, 0.95, 0.94),
            (1.85, 0.34, 0.88, 0.94),
            (2.35, 0.34, 0.72, 0.9),
            (2.55, 0.36, 0.55, 0.78),
        ],
        0.07,
        subdiv,
    )
    # Open bed rails
    body.box(0.88, 0.78, 1.65, 0.06, 0.28, 1.5)
    body.box(-0.88, 0.78, 1.65, 0.06, 0.28, 1.5)
    body.box(0, 0.78, 2.35, 1.76, 0.28, 0.06)
    mirrors(body, -0.1, 1.05, 0.9)
    glass = Mesh("glass")
    glass.loft(
        [
            (-1.35, 0.95, 1.48, 0.78),
            (-0.35, 1.0, 1.52, 0.74),
            (0.35, 0.85, 1.12, 0.76),
        ],
        0.045,
        2 if detail else 1,
    )
    parts = [body, glass]
    if detail:
        trim = Mesh("trim")
        bumpers(trim, 2.52, -2.5, 0.4, 0.92)
        parts.append(trim)
        parts.extend(dark_interior(-1.15, 0.25, 0.36, 0.9, 0.82, seats=2))
    parts.extend(wheel_nodes(1.7, -1.55, 0.36, 0.94, 26 if detail else 12, detail))
    parts.append(lamps_pair("headlamp", 0.58, 2.52, 0.95, 0.38, 0.13))
    parts.append(lamps_pair("taillight", 0.7, -2.5, 0.95, 0.36, 0.14, 0.04))
    return parts


CARS = {
    "mid-sedan": build_sedan,
    "mid-suv": build_suv,
    "mid-hatch": build_hatch,
    "mid-van": build_van,
    "mid-pickup": build_pickup,
}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, builder in CARS.items():
        data = pack({"lod0": builder(True), "lod1": builder(False)})
        path = OUT / f"{name}.glb"
        path.write_bytes(data)
        tris0 = sum(len(m.indices) // 3 for m in builder(True))
        tris1 = sum(len(m.indices) // 3 for m in builder(False))
        print(f"{path.name} bytes={len(data)} lod0_tris≈{tris0} lod1_tris≈{tris1}")


if __name__ == "__main__":
    main()
