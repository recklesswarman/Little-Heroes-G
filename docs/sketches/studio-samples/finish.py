"""Checks a cut-out picture and brings it to one size. finish.py <in.webp|png> ... ; writes <name>.final.webp, prints one line each."""
import sys, pathlib
import numpy as np
from PIL import Image
SIDE, MARGIN = 512, 28
def parts(mask):
    """Sizes of the separate pieces, largest first, on a 64 x 64 grid."""
    m = np.asarray(Image.fromarray((mask * 255).astype('uint8')).resize((64, 64), Image.BOX)) > 100; seen = np.zeros_like(m); out = []
    for y, x in zip(*np.nonzero(m)):
        if seen[y, x]: continue
        todo, n = [(y, x)], 0; seen[y, x] = True
        while todo:
            a, b = todo.pop(); n += 1
            for c, d in ((a+1, b), (a-1, b), (a, b+1), (a, b-1)):
                if 0 <= c < 64 and 0 <= d < 64 and m[c, d] and not seen[c, d]: seen[c, d] = True; todo.append((c, d))
        out.append(n)
    return sorted(out, reverse=True)
def check(im):
    p = np.asarray(im.convert('RGBA')).astype(float); a = p[..., 3] / 255; mask = a > .5; bad = []
    if mask.mean() < .04: return ['nothing left'], {}
    edge = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    ys, xs = np.nonzero(mask); box = mask[ys.min():ys.max()+1, xs.min():xs.max()+1]
    if a[[0, 0, -1, -1], [0, -1, 0, -1]].max() > .05: bad.append('corners not clear')
    if (edge > .5).mean() > .02: bad.append('touches the edge')
    if box.mean() > .97: bad.append('a full box')
    size = parts(mask)
    if len(size) > 1 and size[1] > .06 * size[0]: bad.append(f'{sum(s > .06 * size[0] for s in size)} pieces')
    if ((a > .1) & (a < .9)).sum() / mask.sum() > .12: bad.append('blurry edge')
    lum = (p[..., :3] @ [.2126, .7152, .0722])[mask]; rgb = p[..., :3][mask]
    if lum.mean() < 45: bad.append('too dark')
    if (rgb.max(1) - rgb.min(1)).mean() < 14: bad.append('almost no color')
    return bad, {'light': round(lum.mean()), 'color': round((rgb.max(1) - rgb.min(1)).mean())}
def finish(im):
    im = im.convert('RGBA'); box = im.getchannel('A').point(lambda v: 255 * (v > 20)).getbbox(); im = im.crop(box); room = SIDE - 2 * MARGIN
    k = room / max(im.size); im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    out = Image.new('RGBA', (SIDE, SIDE)); out.paste(im, ((SIDE - im.width) // 2, SIDE - MARGIN - im.height)); return out  # stands on the lower margin
if __name__ == '__main__':
    for f in map(pathlib.Path, sys.argv[1:]):
        im = Image.open(f); bad, told = check(im); print(f'{f.stem:34}', 'ok ' if not bad else 'NO ', ', '.join(bad), told)
        if not bad: finish(im).save(f.with_name(f.stem + '.final.webp'), quality=88)
