"""生成 build/icon.ico（纯 Python，无第三方依赖）。

设计呼应应用本身：提示板收起态是一个「透明圆环」，主窗口是浅色、提示板是深色。
所以图标用深色圆角底 + 浅色圆环 + 一个蓝色圆点（说话/正在听）。

用法：python scripts/make-icon.py
"""
import math
import os
import struct
import zlib

SIZES = [16, 24, 32, 48, 64, 128, 256]
SS = 4  # 超采样倍数

BG = (0x16, 0x1B, 0x22)      # 与提示板兼容模式底色一致
RING = (0xE6, 0xED, 0xF3)    # 浅色环
DOT = (0x3B, 0x82, 0xF6)     # 强调蓝


def rounded_rect_alpha(x, y, size, radius):
    """圆角矩形覆盖判定：点 (x,y) 到圆角矩形的有符号距离。"""
    cx = size / 2.0
    half = size / 2.0 - size * 0.02
    dx = abs(x - cx) - (half - radius)
    dy = abs(y - cx) - (half - radius)
    outside = math.hypot(max(dx, 0.0), max(dy, 0.0))
    inside = min(max(dx, dy), 0.0)
    dist = outside + inside - radius
    return 1.0 if dist <= 0 else 0.0


def render(size):
    radius = size * 0.22
    r_outer = size * 0.345
    r_inner = size * 0.245
    r_dot = size * 0.085
    cx = cy = size / 2.0

    px = bytearray(size * size * 4)
    inv = 1.0 / (SS * SS)
    for y in range(size):
        for x in range(size):
            acc_bg = acc_ring = acc_dot = 0.0
            for sy in range(SS):
                for sx in range(SS):
                    fx = x + (sx + 0.5) / SS
                    fy = y + (sy + 0.5) / SS
                    if rounded_rect_alpha(fx, fy, size, radius) <= 0:
                        continue
                    acc_bg += 1.0
                    d = math.hypot(fx - cx, fy - cy)
                    if r_inner <= d <= r_outer:
                        acc_ring += 1.0
                    if d <= r_dot:
                        acc_dot += 1.0

            a_bg = acc_bg * inv
            if a_bg <= 0:
                continue
            a_ring = acc_ring * inv
            a_dot = acc_dot * inv

            # 环和点在底色之上叠加
            r, g, b = BG
            t = a_ring / a_bg if a_bg else 0.0
            r = r * (1 - t) + RING[0] * t
            g = g * (1 - t) + RING[1] * t
            b = b * (1 - t) + RING[2] * t
            t = a_dot / a_bg if a_bg else 0.0
            r = r * (1 - t) + DOT[0] * t
            g = g * (1 - t) + DOT[1] * t
            b = b * (1 - t) + DOT[2] * t

            i = (y * size + x) * 4
            px[i] = int(round(r))
            px[i + 1] = int(round(g))
            px[i + 2] = int(round(b))
            px[i + 3] = int(round(a_bg * 255))
    return bytes(px)


def png_bytes(size):
    raw = render(size)
    # 每行前加 filter type 0
    stride = size * 4
    scanlines = b''.join(b'\x00' + raw[y * stride:(y + 1) * stride] for y in range(size))

    def chunk(tag, data):
        return (
            struct.pack('>I', len(data))
            + tag
            + data
            + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    return (
        b'\x89PNG\r\n\x1a\n'
        + chunk(b'IHDR', ihdr)
        + chunk(b'IDAT', zlib.compress(scanlines, 9))
        + chunk(b'IEND', b'')
    )


def main():
    out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'build')
    os.makedirs(out_dir, exist_ok=True)
    images = [(s, png_bytes(s)) for s in SIZES]

    header = struct.pack('<HHH', 0, 1, len(images))
    entries = b''
    payload = b''
    offset = 6 + 16 * len(images)
    for size, data in images:
        dim = 0 if size >= 256 else size
        entries += struct.pack(
            '<BBBBHHII', dim, dim, 0, 0, 1, 32, len(data), offset
        )
        payload += data
        offset += len(data)

    target = os.path.join(out_dir, 'icon.ico')
    with open(target, 'wb') as f:
        f.write(header + entries + payload)
    print('wrote', target, os.path.getsize(target), 'bytes')


if __name__ == '__main__':
    main()
