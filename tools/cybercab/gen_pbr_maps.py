#!/usr/bin/env python3
"""Generate lightweight procedural PBR maps for the original Cybercab glTF.

Writes PNG files under tools/cybercab/maps/. Maps are authored for the UV
layouts produced by bake_pbr.mjs (cylindrical body / tire unwraps).
No third-party textures and no manufacturer CAD.
"""
from __future__ import annotations

import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'maps')


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def noise2(x: float, y: float, seed: int = 0) -> float:
    """Value-noise hash in [0, 1]."""
    n = math.sin((x * 127.1 + y * 311.7 + seed * 19.3) * 43758.5453)
    return n - math.floor(n)


def fbm(x: float, y: float, octaves: int = 4, seed: int = 0) -> float:
    amp = 0.5
    freq = 1.0
    total = 0.0
    norm = 0.0
    for i in range(octaves):
        total += amp * noise2(x * freq, y * freq, seed + i * 17)
        norm += amp
        amp *= 0.5
        freq *= 2.0
    return total / norm if norm else 0.0


def paint_orm(size: int = 512) -> Image.Image:
    """Packed ORM: R=AO, G=roughness, B=metalness. Flake + panel seams for clearcoat."""
    img = Image.new('RGB', (size, size))
    px = img.load()
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            # Soft panel seams (horizontal belts + a few vertical cuts).
            seam = 0.0
            for band in (0.14, 0.36, 0.52, 0.68, 0.84):
                seam = max(seam, clamp(1.0 - abs(v - band) * 110.0) * 0.28)
            for cut in (0.08, 0.28, 0.5, 0.72, 0.92):
                seam = max(seam, clamp(1.0 - abs(u - cut) * 140.0) * 0.2)
            # Door / fender crease suggestion along mid body.
            crease = clamp(1.0 - abs(v - 0.48) * 55.0) * clamp(1.0 - abs(u - 0.5) * 2.2) * 0.12
            seam = max(seam, crease)
            # Edge darkening toward UV poles / roof edges.
            edge = clamp((abs(u - 0.5) * 1.75) ** 2.5) * 0.22 + clamp((abs(v - 0.5) * 1.55) ** 2.3) * 0.14
            flake = fbm(u * 72.0, v * 72.0, 5, 3)
            streak = fbm(u * 18.0 + v * 40.0, v * 6.0, 3, 21)
            micro = fbm(u * 160.0, v * 160.0, 3, 9)
            ao = clamp(1.0 - seam - edge - flake * 0.05 - streak * 0.03)
            # Clearcoat-friendly: keep fields smooth, raise roughness only in seams.
            rough = clamp(0.16 + flake * 0.12 + micro * 0.04 + seam * 0.22 + streak * 0.03)
            metal = clamp(0.78 + flake * 0.1 - seam * 0.18 - edge * 0.06)
            px[x, y] = (int(ao * 255), int(rough * 255), int(metal * 255))
    return img.filter(ImageFilter.GaussianBlur(radius=0.45))


def paint_albedo(size: int = 512) -> Image.Image:
    """Champagne base with warm flake + light dirt in recesses (multiplies material color)."""
    img = Image.new('RGB', (size, size))
    px = img.load()
    base = (255, 242, 220)
    cool = (236, 232, 228)
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            flake = fbm(u * 80.0, v * 80.0, 5, 2)
            streak = fbm(u * 14.0 + v * 36.0, v * 5.0, 3, 15)
            dirt = 0.0
            for band in (0.14, 0.36, 0.68, 0.84):
                dirt = max(dirt, clamp(1.0 - abs(v - band) * 85.0) * 0.1)
            for cut in (0.08, 0.5, 0.92):
                dirt = max(dirt, clamp(1.0 - abs(u - cut) * 120.0) * 0.06)
            mix = clamp(0.35 + streak * 0.45 + flake * 0.15)
            r = base[0] * (1.0 - mix) + cool[0] * mix
            g = base[1] * (1.0 - mix) + cool[1] * mix
            b = base[2] * (1.0 - mix) + cool[2] * mix
            shade = 1.0 - dirt - flake * 0.04 - streak * 0.02
            # Subtle metallic sparkle in albedo (very light).
            spark = 1.0 + (flake - 0.5) * 0.045
            px[x, y] = tuple(int(clamp(c / 255.0 * shade * spark) * 255) for c in (r, g, b))
    return img


def tire_albedo(size: int = 512) -> Image.Image:
    """Tread + sidewall ridges. U = circumference, V = across tire width."""
    img = Image.new('RGB', (size, size))
    px = img.load()
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            sidewall = 1.0 if v < 0.17 or v > 0.83 else 0.0
            ring = 0.0
            if sidewall:
                ring = 0.7 if int((u * 56.0) % 2) == 0 else 0.15
                letter = clamp(1.0 - abs(((u * 8.0) % 1.0) - 0.5) * 8.0) * 0.25
                ring = ring * 0.4 + letter
            groove = 0.0
            if 0.26 < v < 0.74:
                g1 = clamp(1.0 - abs(((v - 0.38) * 32.0) % 2.0 - 1.0) * 7.0)
                g2 = clamp(1.0 - abs(((u * 22.0 + v * 3.0) % 1.0) - 0.5) * 12.0)
                g3 = clamp(1.0 - abs(((u * 11.0 - v * 4.0) % 1.0) - 0.5) * 14.0)
                groove = max(g1, g2 * 0.75, g3 * 0.55) * 0.55
            n = fbm(u * 36.0, v * 12.0, 3, 5) * 0.1
            level = 0.12 - groove * 0.09 - n
            if sidewall:
                level = 0.08 - ring * 0.045
            c = int(clamp(level) * 255)
            px[x, y] = (c, c, c)
    return img


def tire_rough(size: int = 512) -> Image.Image:
    img = Image.new('L', (size, size))
    px = img.load()
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            sidewall = v < 0.17 or v > 0.83
            n = fbm(u * 44.0, v * 14.0, 3, 7)
            rough = 0.52 + n * 0.12 if sidewall else 0.82 + n * 0.12
            if 0.26 < v < 0.74 and abs(((v - 0.38) * 32.0) % 2.0 - 1.0) < 0.1:
                rough = min(0.96, rough + 0.1)
            px[x, y] = int(clamp(rough) * 255)
    return img


def cabin_ao(size: int = 512) -> Image.Image:
    """Soft cabin darkening for shell / interior-facing paint UVs."""
    img = Image.new('L', (size, size))
    px = img.load()
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            edge = clamp((abs(u - 0.5) * 1.95) ** 2.05) * 0.42 + clamp((abs(v - 0.55) * 1.75) ** 2.15) * 0.34
            floor = clamp((v - 0.72) * 3.2) * 0.22
            cave = fbm(u * 7.0, v * 7.0, 4, 11) * 0.1
            seam = 0.0
            for band in (0.22, 0.48, 0.7):
                seam = max(seam, clamp(1.0 - abs(v - band) * 70.0) * 0.12)
            ao = clamp(0.42 + (1.0 - edge - floor) * 0.5 - cave - seam)
            px[x, y] = int(ao * 255)
    return img.filter(ImageFilter.GaussianBlur(radius=1.4))


def screen_emissive(size: int = 384) -> Image.Image:
    """Soft landscape UI glow for the cabin screen (original artwork, not Tesla UI)."""
    img = Image.new('RGB', (size, size), (3, 8, 12))
    draw = ImageDraw.Draw(img)
    # Status strip
    draw.rectangle([14, 18, size - 14, 44], fill=(14, 78, 76))
    draw.ellipse([22, 24, 34, 36], fill=(0, 220, 190))
    # Map card
    draw.rounded_rectangle([20, 58, size // 2 - 6, size - 32], radius=12, fill=(10, 24, 30))
    # Route polyline
    pts = [
        (34, size - 56), (58, size - 108), (88, 130), (118, 88), (148, 70),
    ]
    draw.line(pts, fill=(0, 220, 200), width=4)
    draw.ellipse([pts[-1][0] - 5, pts[-1][1] - 5, pts[-1][0] + 5, pts[-1][1] + 5], fill=(255, 214, 110))
    draw.ellipse([pts[0][0] - 4, pts[0][1] - 4, pts[0][0] + 4, pts[0][1] + 4], fill=(120, 200, 255))
    # Side cards
    draw.rounded_rectangle([size // 2 + 6, 58, size - 20, 128], radius=10, fill=(18, 34, 40))
    draw.rounded_rectangle([size // 2 + 6, 142, size - 20, size - 32], radius=10, fill=(14, 28, 34))
    # Fake sparkline / progress
    mid = size // 2 + 24
    draw.line([(mid, 168), (mid + 40, 158), (mid + 70, 172), (mid + 110, 150)], fill=(0, 180, 160), width=2)
    glow = img.filter(ImageFilter.GaussianBlur(radius=3.0))
    return Image.blend(img, glow, 0.4)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    random.seed(7)
    paint_orm().save(os.path.join(OUT, 'paint-orm.png'))
    paint_albedo().save(os.path.join(OUT, 'paint-albedo.png'))
    tire_albedo().save(os.path.join(OUT, 'tire-albedo.png'))
    tire_rough().save(os.path.join(OUT, 'tire-rough.png'))
    cabin_ao().save(os.path.join(OUT, 'cabin-ao.png'))
    screen_emissive().save(os.path.join(OUT, 'screen-emissive.png'))
    print('wrote maps to', OUT)


if __name__ == '__main__':
    main()
