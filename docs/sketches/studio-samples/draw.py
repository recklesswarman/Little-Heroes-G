"""Draws one sample with the family's own picture Worker and writes down how it was made.
draw.py <name> <prompt> [--mode text|edit|item] [--ref file ...] [--seed n]   Limit: 50 pictures in all; any refusal by the Worker stops it."""
import argparse, base64, datetime, io, json, pathlib, sys, urllib.request
from PIL import Image
HERE = pathlib.Path(__file__).parent; LOG = HERE / 'record.jsonl'
URL = 'https://little-heroes-free-image-api.recklesswarman.workers.dev/'
STYLE = ('Soft 3D vinyl toy figure, smooth matte plastic, rounded chunky shapes, rich clean colors, '
         'soft even studio light from the upper left, slight three-quarter view, whole object visible and centered with a wide margin, '
         'plain light gray background, no pedestal, no text, no letters, no people. ')
def uri(path, side=508):
    im = Image.open(path).convert('RGBA'); im.thumbnail((side, side))
    flat = Image.new('RGB', im.size, (232, 234, 238)); flat.paste(im, mask=im)
    b = io.BytesIO(); flat.save(b, 'PNG'); return 'data:image/png;base64,' + base64.b64encode(b.getvalue()).decode()
def post(path, body):
    r = urllib.request.Request(URL + path, json.dumps(body).encode(), {'Content-Type': 'application/json', 'Origin': 'http://localhost:3000', 'User-Agent': 'studio-samples'})
    return json.load(urllib.request.urlopen(r, timeout=110))
def save(d, to): to.write_bytes(base64.b64decode(d['dataUri'].split(',', 1)[1]))
p = argparse.ArgumentParser(); p.add_argument('name'); p.add_argument('prompt'); p.add_argument('--mode', default='text'); p.add_argument('--ref', nargs='*', default=[]); p.add_argument('--seed', type=int, default=7)
a = p.parse_args(); today = datetime.datetime.now(datetime.UTC).date().isoformat()
done = [json.loads(l) for l in LOG.read_text().splitlines()] if LOG.exists() else []
if len(done) >= 50: sys.exit('50 pictures drawn: stop here')
body = {'prompt': a.prompt if a.mode == 'edit' else STYLE + a.prompt, 'seed': a.seed, 'format': 'json', 'model': '@cf/black-forest-labs/flux-2-klein-4b'}
if a.mode == 'edit': body |= {'mode': 'edit', 'image': uri(a.ref[0], 1024)}
if a.mode == 'item': body |= {'mode': 'item', 'referenceImages': [uri(r) for r in a.ref]}
got = post('', body); rec = {k: got.get(k) for k in ('model', 'usedReferences')} | {'name': a.name, 'day': today, 'mode': a.mode, 'seed': a.seed, 'refs': a.ref, 'prompt': body['prompt']}
with LOG.open('a') as f: f.write(json.dumps(rec) + '\n')
raw = HERE / f'{a.name}.raw.jpg'; save(got, raw)
cut = post('cutout', {'image': 'data:image/jpeg;base64,' + base64.b64encode(raw.read_bytes()).decode()}); print(a.name, got.get('model'), 'cut out:', cut['cutout'])
if cut['cutout']: save(cut, HERE / f'{a.name}.webp')
