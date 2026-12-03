#!/usr/bin/env python3
"""
将 SRT 中文硬字幕以高对比度圆角胶囊样式渲染至 1080p 帧序列，并封装为 H.264 + AAC 演示 MP4。
不依赖 ffmpeg libass/freetype 滤镜，在 macOS 标准 Homebrew ffmpeg 下 100% 稳定运行。
"""
import math
import os
import re
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    '/System/Library/Fonts/STHeiti Medium.ttc',
    '/System/Library/Fonts/Supplemental/Songti.ttc',
]


def parse_srt_time(s: str) -> float:
    h, m, sec_ms = s.split(':')
    sec, ms = sec_ms.split(',')
    return int(h) * 3600 + int(m) * 60 + int(sec) + int(ms) / 1000.0


def load_cues(srt_path: str):
    cues = []
    raw = open(srt_path, 'r', encoding='utf-8').read().strip()
    for block in re.split(r'\n\s*\n', raw):
        lines = [l.strip() for l in block.splitlines() if l.strip()]
        if len(lines) >= 3 and '-->' in lines[1]:
            t0, t1 = [parse_srt_time(x.strip()) for x in lines[1].split('-->')]
            text = ' '.join(lines[2:])
            cues.append((t0, t1, text))
    return cues


def render_batch(args):
    batch, norm_dir, sub_dir, cues, fps, font_path = args
    font = ImageFont.truetype(font_path, 30)

    def find_cue(t: float) -> str:
        for t0, t1, txt in cues:
            if t0 <= t <= t1:
                return txt
        return ''

    # 缓存每种文本对应的字幕图层，大幅加速重复帧合成
    overlay_cache = {}
    for idx, fname in batch:
        t = idx / fps
        text = find_cue(t)
        src = os.path.join(norm_dir, fname)
        dst = os.path.join(sub_dir, fname)
        if not text:
            if os.path.exists(dst):
                os.remove(dst)
            os.link(src, dst)
            continue

        im = Image.open(src).convert('RGBA')
        overlay = overlay_cache.get(text)
        if overlay is None:
            overlay = Image.new('RGBA', im.size, (0, 0, 0, 0))
            draw = ImageDraw.Draw(overlay)
            max_w = 1600
            lines = []
            cur = ''
            for ch in text:
                test = cur + ch
                bbox = draw.textbbox((0, 0), test, font=font)
                if bbox[2] - bbox[0] > max_w and cur:
                    lines.append(cur)
                    cur = ch
                else:
                    cur = test
            if cur:
                lines.append(cur)

            line_widths, line_heights = [], []
            for l in lines:
                bb = draw.textbbox((0, 0), l, font=font)
                line_widths.append(bb[2] - bb[0])
                line_heights.append(bb[3] - bb[1])

            pad_x, pad_y, gap = 28, 14, 10
            box_w = max(line_widths) + pad_x * 2
            box_h = sum(line_heights) + gap * (len(lines) - 1) + pad_y * 2
            x0 = (im.width - box_w) // 2
            y0 = im.height - box_h - 32
            draw.rounded_rectangle(
                [x0, y0, x0 + box_w, y0 + box_h],
                radius=14,
                fill=(15, 23, 42, 214),
                outline=(255, 255, 255, 42),
                width=1,
            )
            cy = y0 + pad_y
            for l, lw, lh in zip(lines, line_widths, line_heights):
                lx = (im.width - lw) // 2
                draw.text((lx, cy - 2), l, font=font, fill=(255, 255, 255, 255))
                cy += lh + gap
            overlay_cache[text] = overlay

        out = Image.alpha_composite(im, overlay).convert('RGB')
        out.save(dst, 'JPEG', quality=90)


def main():
    if len(sys.argv) != 5:
        print('Usage: burn-subtitles-mux.py <norm_dir> <wav_path> <srt_path> <out_mp4>')
        sys.exit(2)

    norm_dir, wav_path, srt_path, out_mp4 = sys.argv[1:5]
    sub_dir = os.path.join(os.path.dirname(norm_dir), 'sub_frames')
    os.makedirs(sub_dir, exist_ok=True)

    font_path = next((p for p in FONT_CANDIDATES if os.path.exists(p)), None)
    if not font_path:
        raise RuntimeError('未找到可用的中文字体')

    cues = load_cues(srt_path)
    files = sorted(f for f in os.listdir(norm_dir) if f.endswith('.jpg'))
    n_frames = len(files)
    wav_dur = float(
        subprocess.check_output(
            [
                'ffprobe',
                '-v',
                'error',
                '-show_entries',
                'format=duration',
                '-of',
                'default=noprint_wrappers=1:nokey=1',
                wav_path,
            ]
        )
        .decode()
        .strip()
    )
    fps = n_frames / wav_dur
    print(f'Cues={len(cues)} Frames={n_frames} WavDur={wav_dur:.2f}s FPS={fps:.4f} Font={font_path}')

    workers = min(8, os.cpu_count() or 4)
    indexed = list(enumerate(files))
    chunk = math.ceil(len(indexed) / workers)
    tasks = [
        (indexed[i : i + chunk], norm_dir, sub_dir, cues, fps, font_path)
        for i in range(0, len(indexed), chunk)
    ]
    with ProcessPoolExecutor(max_workers=workers) as ex:
        list(ex.map(render_batch, tasks))
    print('SUBTITLES_BURNED_OK')

    cmd = [
        'ffmpeg',
        '-y',
        '-framerate',
        f'{fps:.4f}',
        '-i',
        os.path.join(sub_dir, 'f_%05d.jpg'),
        '-i',
        wav_path,
        '-vf',
        'fps=30',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        '-shortest',
        out_mp4,
    ]
    subprocess.run(cmd, check=True)
    size_mb = os.path.getsize(out_mp4) / 1024 / 1024
    print(f'MP4_READY: {out_mp4} ({size_mb:.2f} MB)')


if __name__ == '__main__':
    main()
