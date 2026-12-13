"""Generate minimal PNG and SVG app icons for ThisFreakingList (stdlib only)."""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

BG_RGB = (0x0B, 0x0B, 0x0B)
ACCENT_RGB = (0xFF, 0x5A, 0x1F)

# Normalized checkmark control points and stroke radius in [0, 1] space
CHECK_P0 = (0.26, 0.52)
CHECK_P1 = (0.42, 0.68)
CHECK_P2 = (0.74, 0.33)
CHECK_RADIUS = 0.068
CORNER_RADIUS = 0.22


def _dist_point_to_segment(
    px: float, py: float, ax: float, ay: float, bx: float, by: float
) -> float:
    dx = bx - ax
    dy = by - ay
    len_sq = dx * dx + dy * dy
    if len_sq == 0.0:
        return math.hypot(px - ax, py - ay)
    t = ((px - ax) * dx + (py - ay) * dy) / len_sq
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    cx = ax + t * dx
    cy = ay + t * dy
    return math.hypot(px - cx, py - cy)


def _scale_point(pt: tuple[float, float], scale: float) -> tuple[float, float]:
    return (0.5 + (pt[0] - 0.5) * scale, 0.5 + (pt[1] - 0.5) * scale)


def _sdf_rounded_box(x: float, y: float, radius: float) -> float:
    half = 0.5 - radius
    qx = abs(x - 0.5) - half
    qy = abs(y - 0.5) - half
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    inside = min(max(qx, qy), 0.0)
    return outside + inside - radius


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type)
    crc = zlib.crc32(data, crc) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def _encode_png(width: int, height: int, rows: bytes, color_type: int) -> bytes:
    sig = b"\x89PNG\r\n\x1a\n"
    ihdr = struct.pack(">IIBBBBB", width, height, 8, color_type, 0, 0, 0)
    idat = zlib.compress(rows, level=9)
    return (
        sig
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def render_icon(
    size: int,
    *,
    rounded: bool,
    opaque: bool,
    artwork_scale: float = 1.0,
) -> bytes:
    """Render a square icon with 4x4 supersampled anti-aliasing."""
    p0x, p0y = _scale_point(CHECK_P0, artwork_scale)
    p1x, p1y = _scale_point(CHECK_P1, artwork_scale)
    p2x, p2y = _scale_point(CHECK_P2, artwork_scale)
    stroke_r = CHECK_RADIUS * artwork_scale

    bg_r, bg_g, bg_b = BG_RGB
    ac_r, ac_g, ac_b = ACCENT_RGB

    inv_size = 1.0 / size
    margin = inv_size * 1.1  # strictly larger than max subsample offset (0.71 * px)
    sub_offsets = (0.125, 0.375, 0.625, 0.875)

    channels = 3 if opaque else 4
    color_type = 2 if opaque else 6
    row_stride = 1 + size * channels
    buf = bytearray(row_stride * size)

    bg_pixel = bytes((bg_r, bg_g, bg_b)) if opaque else bytes((bg_r, bg_g, bg_b, 255))
    ac_pixel = bytes((ac_r, ac_g, ac_b)) if opaque else bytes((ac_r, ac_g, ac_b, 255))
    clear_pixel = b"\x00\x00\x00\x00"

    for py in range(size):
        row_start = py * row_stride
        buf[row_start] = 0  # PNG filter type 0 (None)
        cy = (py + 0.5) * inv_size

        for px in range(size):
            cx = (px + 0.5) * inv_size
            dst = row_start + 1 + px * channels

            if rounded and not opaque:
                d_bg = _sdf_rounded_box(cx, cy, CORNER_RADIUS)
                if d_bg > margin:
                    buf[dst : dst + 4] = clear_pixel
                    continue
                bg_fully_inside = d_bg < -margin
            else:
                bg_fully_inside = True

            d_check = min(
                _dist_point_to_segment(cx, cy, p0x, p0y, p1x, p1y),
                _dist_point_to_segment(cx, cy, p1x, p1y, p2x, p2y),
            )

            if bg_fully_inside:
                if d_check > stroke_r + margin:
                    buf[dst : dst + channels] = bg_pixel
                    continue
                if d_check < stroke_r - margin:
                    buf[dst : dst + channels] = ac_pixel
                    continue

            # Exact 4x4 supersampling near any geometric boundary
            sum_r = 0.0
            sum_g = 0.0
            sum_b = 0.0
            sum_a = 0

            for oy in sub_offsets:
                sy = (py + oy) * inv_size
                for ox in sub_offsets:
                    sx = (px + ox) * inv_size
                    if rounded and not opaque and not bg_fully_inside:
                        if _sdf_rounded_box(sx, sy, CORNER_RADIUS) > 0.0:
                            continue
                    sum_a += 1
                    sd = min(
                        _dist_point_to_segment(sx, sy, p0x, p0y, p1x, p1y),
                        _dist_point_to_segment(sx, sy, p1x, p1y, p2x, p2y),
                    )
                    if sd <= stroke_r:
                        sum_r += ac_r
                        sum_g += ac_g
                        sum_b += ac_b
                    else:
                        sum_r += bg_r
                        sum_g += bg_g
                        sum_b += bg_b

            if opaque:
                buf[dst] = round(sum_r / 16.0)
                buf[dst + 1] = round(sum_g / 16.0)
                buf[dst + 2] = round(sum_b / 16.0)
            else:
                if sum_a == 0:
                    buf[dst : dst + 4] = clear_pixel
                else:
                    buf[dst] = round(sum_r / sum_a)
                    buf[dst + 1] = round(sum_g / sum_a)
                    buf[dst + 2] = round(sum_b / sum_a)
                    buf[dst + 3] = round((sum_a / 16.0) * 255.0)

    return _encode_png(size, size, bytes(buf), color_type)


def build_svg() -> str:
    size = 512.0
    x0, y0 = CHECK_P0[0] * size, CHECK_P0[1] * size
    x1, y1 = CHECK_P1[0] * size, CHECK_P1[1] * size
    x2, y2 = CHECK_P2[0] * size, CHECK_P2[1] * size
    stroke_w = CHECK_RADIUS * 2.0 * size
    rx = CORNER_RADIUS * size

    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n'
        f'  <rect width="512" height="512" rx="{rx:.2f}" fill="#0B0B0B"/>\n'
        f'  <path d="M {x0:.2f} {y0:.2f} L {x1:.2f} {y1:.2f} L {x2:.2f} {y2:.2f}" '
        f'fill="none" stroke="#FF5A1F" stroke-width="{stroke_w:.2f}" '
        'stroke-linecap="round" stroke-linejoin="round"/>\n'
        "</svg>\n"
    )


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    icons_dir = root / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)

    specs = [
        ("icon-192.png", 192, True, False, 1.0),
        ("icon-512.png", 512, True, False, 1.0),
        ("icon-maskable-512.png", 512, False, True, 0.78),
        ("apple-touch-icon.png", 180, False, True, 1.0),
        ("favicon-32.png", 32, True, False, 1.0),
    ]

    for filename, size, rounded, opaque, scale in specs:
        png_bytes = render_icon(
            size, rounded=rounded, opaque=opaque, artwork_scale=scale
        )
        out_path = icons_dir / filename
        out_path.write_bytes(png_bytes)
        print(f"Wrote {out_path.name} ({size}x{size}, {len(png_bytes)} bytes)")

    svg_path = icons_dir / "icon.svg"
    svg_path.write_text(build_svg(), encoding="utf-8")
    print(f"Wrote {svg_path.name}")


if __name__ == "__main__":
    main()
