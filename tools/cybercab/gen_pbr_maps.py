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
    """Packed ORM: R=AO, G=roughness, B=metalness. Subtle flake + panel AO."""
    img = Image.new('RGB', (size, size))
    px = img.load()
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            # Soft panel seams (horizontal belts + a few vertical cuts).
            seam = 0.0
            for band in (0.18, 0.42, 0.58, 0.76):
                seam = max(seam, clamp(1.0 - abs(v - band) * 90.0) * 0.22)
            for cut in (0.12, 0.5, 0.88):
                seam = max(seam, clamp(1.0 - abs(u - cut) * 110.0) * 0.16)
            # Edge darkening toward UV poles / roof edges.
            edge = clamp((abs(u - 0.5) * 1.7) ** 2.4) * 0.18 + clamp((abs(v - 0.5) * 1.5) ** 2.2) * 0.12
            flake = fbm(u * 48.0, v * 48.0, 5, 3)
            micro = fbm(u * 120.0, v * 120.0, 3, 9)
            ao = clamp(1.0 - seam - edge - flake * 0.04)
            rough = clamp(0.22 + flake * 0.16 + micro * 0.05 + seam * 0.08)
            metal = clamp(0.70 + flake * 0.08 - seam * 0.12)
            px[x, y] = (int(ao * 255), int(rough * 255), int(metal * 255))
    return img.filter(ImageFilter.GaussianBlur(radius=0.6))


def paint_albedo(size: int = 512) -> Image.Image:
    """Champagne base with very light dirt in recesses (multiplies material color)."""
    img = Image.new('RGB', (size, size))
    px = img.load()
    base = (255, 245, 225)
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            flake = fbm(u * 64.0, v * 64.0, 4, 2)
            dirt = 0.0
            for band in (0.18, 0.42, 0.76):
                dirt = max(dirt, clamp(1.0 - abs(v - band) * 70.0) * 0.08)
            shade = 1.0 - dirt - flake * 0.035
            px[x, y] = tuple(int(clamp(c / 255.0 * shade) * 255) for c in base)
    return img


def tire_albedo(size: int = 512) -> Image.Image:
    """Tread + sidewall ridges. U = circumference, V = across tire width."""
    img = Image.new('RGB', (size, size))
    px = img.load()
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            # Sidewall rings near the edges of V.
            sidewall = 1.0 if v < 0.18 or v > 0.82 else 0.0
            ring = 0.0
            if sidewall:
                ring = 0.55 if int((u * 48.0) % 2) == 0 else 0.0
                ring *= 0.35
            # Center tread grooves.
            groove = 0.0
            if 0.28 < v < 0.72:
                g1 = clamp(1.0 - abs(((v - 0.4) * 28.0) % 2.0 - 1.0) * 6.0)
                g2 = clamp(1.0 - abs(((u * 18.0 + v * 2.0) % 1.0) - 0.5) * 10.0)
                groove = max(g1, g2 * 0.7) * 0.45
            n = fbm(u * 30.0, v * 10.0, 3, 5) * 0.08
            level = 0.10 - groove * 0.07 - ring * 0.04 - n
            if sidewall:
                level = 0.07 - ring * 0.03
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
            sidewall = v < 0.18 or v > 0.82
            n = fbm(u * 40.0, v * 12.0, 3, 7)
            rough = 0.58 + n * 0.12 if sidewall else 0.78 + n * 0.14
            if 0.28 < v < 0.72 and abs(((v - 0.4) * 28.0) % 2.0 - 1.0) < 0.12:
                rough = min(0.95, rough + 0.08)
            px[x, y] = int(clamp(rough) * 255)
    return img


def cabin_ao(size: int = 256) -> Image.Image:
    """Soft cabin darkening for shell / interior-facing paint UVs."""
    img = Image.new('L', (size, size))
    px = img.load()
    for y in range(size):
        v = y / (size - 1)
        for x in range(size):
            u = x / (size - 1)
            edge = clamp((abs(u - 0.5) * 1.9) ** 2.0) * 0.35 + clamp((abs(v - 0.55) * 1.7) ** 2.1) * 0.28
            cave = fbm(u * 6.0, v * 6.0, 3, 11) * 0.08
            ao = clamp(0.55 + (1.0 - edge) * 0.4 - cave)
            px[x, y] = int(ao * 255)
    return img.filter(ImageFilter.GaussianBlur(radius=1.2))


def screen_emissive(size: int = 256) -> Image.Image:
    """Soft landscape UI glow for the cabin screen (original artwork, not Tesla UI)."""
    img = Image.new('RGB', (size, size), (4, 10, 14))
    draw = ImageDraw.Draw(img)
    # Status strip
    draw.rectangle([12, 16, size - 12, 36], fill=(18, 90, 88))
    # Map card
    draw.rounded_rectangle([18, 48, size // 2 - 8, size - 28], radius=10, fill=(12, 28, 34))
    # Route polyline
    pts = [(28, size - 48), (50, size - 90), (70, 100), (90, 70), (110, 58)]
    draw.line(pts, fill=(0, 210, 190), width=3)
    draw.ellipse([pts[-1][0] - 4, pts[-1][1] - 4, pts[-1][0] + 4, pts[-1][1] + 4], fill=(255, 220, 120))
    # Side cards
    draw.rounded_rectangle([size // 2 + 4, 48, size - 18, 110], radius=8, fill=(20, 36, 42))
    draw.rounded_rectangle([size // 2 + 4, 122, size - 18, size - 28], radius=8, fill=(16, 30, 36))
    # Soft bloom
    glow = img.filter(ImageFilter.GaussianBlur(radius=2.5))
    return Image.blend(img, glow, 0.35)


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
