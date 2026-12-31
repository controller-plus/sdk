#!/usr/bin/env python3
"""play.py <game id> [options]: builds the games with memory checks, lets a player play one, and makes a picture sheet or a film.
  --player bot|idle|mash   who plays (bot: the game's own)      --seconds 40    --seed 1
  --sheet out.png          12 moments of the round, 3 times enlarged (--shots 12, --from 0 seconds, --every 60 steps between them)
  --film out.mp4           30 pictures a second, 4 times enlarged
  --screen play|shelf|result
  --shapes                 the keys show cross, circle, square and triangle, in their places' colours
  --rounds                 only the numbers: ten seeds each for bot, idle and mash"""
import argparse, os, struct, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw, ImageFont
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
a.add_argument('game'); a.add_argument('--player', default='bot'); a.add_argument('--seconds', type=float, default=40); a.add_argument('--seed', type=int, default=1); a.add_argument('--sheet'); a.add_argument('--shapes', action='store_true'); a.add_argument('--film'); a.add_argument('--shots', type=int, default=12); a.add_argument('--from', dest='start', type=float, default=0); a.add_argument('--every', type=int, default=60); a.add_argument('--screen', default='play'); a.add_argument('--rounds', action='store_true'); a.add_argument('--zoom', type=int, default=3)
o = a.parse_args(); os.environ.update({'POCKET_SHAPES': '1'} if o.shapes else {}); build = os.path.join(HERE, 'build'); os.makedirs(build, exist_ok=True); exe = os.path.join(build, 'run')
src = [os.path.join(HERE, f) for f in ('pocket.c', 'catalog.c', 'tools/run.c')] + sorted(os.path.join(HERE, 'games', f) for f in os.listdir(os.path.join(HERE, 'games')) if f.endswith('.c'))
newest = max(os.path.getmtime(f) for f in src + [os.path.join(HERE, 'pocket.h')])
if not os.path.exists(exe) or os.path.getmtime(exe) < newest:
    r = subprocess.run(['cc', '-std=c11', '-O1', '-g', '-Wall', '-Wextra', '-Wno-missing-field-initializers', '-Wno-missing-braces', '-Wno-unused-parameter', '-Wno-misleading-indentation', '-fsanitize=address,undefined', '-fno-sanitize-recover=all', '-o', exe] + src)
    if r.returncode: sys.exit('it does not compile')
PAL = [(0xD6,0xE2,0xB0),(0xB7,0xC8,0x8E),(0x90,0xA6,0x6E),(0x63,0x7C,0x50),(0x3B,0x52,0x39),(0x1A,0x28,0x1F),(0xF7,0xF6,0xDC),(0xDB,0x48,0x3B),(0x8C,0x29,0x30),(0xEF,0x90,0x3C),(0xF8,0xCF,0x5A),(0x4B,0x92,0xC4),(0x2A,0x47,0x78),(0x92,0xD8,0xD0),(0xF1,0xC0,0x97),(0x86,0x56,0x3B),(0x5C,0xA8,0x4B),(0xBE,0x63,0x8C)]
ASSETS = next(d for d in (os.path.join(HERE, 'tools'), os.path.join(HERE, '..', 'assets')) if os.path.exists(os.path.join(d, 'Silkscreen-Bold.ttf')))
FONT = os.path.join(ASSETS, 'Silkscreen-Regular.ttf'); BOLD = os.path.join(ASSETS, 'Silkscreen-Bold.ttf')
def run(player, seconds, seed, every=0, file='-', screen='play', skip=0):
    r = subprocess.run([exe, o.game, player, str(seconds), str(seed), str(every), file, screen, str(skip)], capture_output=True, text=True)
    if r.returncode: print(r.stdout[-600:]); print(r.stderr[-3000:]); sys.exit(f'the game broke (seed {seed}, {player})')
    return r.stdout.strip()
if o.rounds:
    jobs = [(p, s) for p in ('bot', 'idle', 'mash') for s in range(1, 11)]
    with ThreadPoolExecutor(5) as pool: res = list(pool.map(lambda j: run(j[0], 150, j[1]).splitlines()[-1], jobs))
    for (p, s), line in zip(jobs, res): print(f'{p:5} seed {s:2}: {line}')
    sys.exit()
def frames(path, z):
    d = open(path, 'rb').read(); i = 0
    while i < len(d):
        w, h, n, t = struct.unpack_from('<4i', d, i); i += 16; im = Image.frombytes('RGBA', (w, h), d[i:i + w * h * 4]).convert('RGB').resize((w * z, h * z), Image.NEAREST); i += w * h * 4; dr = ImageDraw.Draw(im); dr.fontmode = '1'
        for _ in range(n):
            x, y, width, size, align, color, number = struct.unpack_from('<7i', d, i); i += 28; text = d[i:i + 80].split(b'\0')[0].decode().replace('{0}', str(number)).replace('{A}', 'A').replace('{B}', 'B').upper(); i += 80; px = size * z
            f = ImageFont.truetype(BOLD if size > 8 else FONT, px)
            while f.getlength(text) > width * z and px > 6: px -= 1; f = ImageFont.truetype(BOLD if size > 8 else FONT, px)
            long = f.getlength(text); left = x * z - (long / 2 if align == 1 else long if align == 2 else 0); dr.text((left, y * z - px * 0.2), text, font=f, fill=PAL[color % len(PAL)])
        yield t, im
if o.sheet:
    tmp = os.path.join(build, f'sheet-{os.getpid()}.bin'); print(run(o.player, o.start + o.every * o.shots / 60 + (60 if o.screen == 'result' else 0.1), o.seed, o.every, tmp, o.screen, int(o.start * 60)))
    fs = list(frames(tmp, o.zoom))[:o.shots]; os.unlink(tmp); cols = 3 if len(fs) > 4 else 2; w, h = fs[0][1].size
    sheet = Image.new('RGB', (cols * (w + 8) + 8, -(-len(fs) // cols) * (h + 8) + 8), (40, 40, 44))
    for k, (t, im) in enumerate(fs): sheet.paste(im, (8 + k % cols * (w + 8), 8 + k // cols * (h + 8)))
    sheet.save(o.sheet); print(o.sheet, sheet.size, f'{len(fs)} moments')
elif o.film:
    tmp = os.path.join(build, f'film-{os.getpid()}.bin'); print(run(o.player, o.start + o.seconds, o.seed, 2, tmp, o.screen, int(o.start * 60))); p = None
    for t, im in frames(tmp, 4):
        if not p: p = subprocess.Popen(['/opt/homebrew/bin/ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{im.width}x{im.height}', '-r', '30', '-i', '-', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', o.film], stdin=subprocess.PIPE)
        p.stdin.write(im.tobytes())
    p.stdin.close(); p.wait(); os.unlink(tmp); print(o.film)
else: print(run(o.player, o.seconds, o.seed))
