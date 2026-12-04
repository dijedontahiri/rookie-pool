"""Build a metric broadloom repeat from the existing arena wool scan."""
from pathlib import Path
import numpy as np
from PIL import Image

root = Path(__file__).resolve().parents[1] / 'assets'
scan = np.asarray(Image.open(root/'arena-wool-color.webp').convert('L').resize((384, 384)), dtype=float)
y, x = np.mgrid[:1024, :1024] / 1024
rng = np.random.default_rng(81)
# Six complete weaves across 2.4 m. Periodic interpolation preserves the join under the rails.
def tile(size):
    source = rng.normal(0, 1, (size, size))
    source = np.tile(source, (3,3)).astype('float32')
    enlarged = Image.fromarray(source).resize((3072,3072),Image.Resampling.BICUBIC)
    return np.asarray(enlarged)[1024:2048,1024:2048]

grain = scan[(y*384*6).astype(int)%384,(x*384*6).astype(int)%384]
grain = (grain - grain.mean())/max(1,grain.std())
pile = 190 + 5.8*tile(5) + 3.9*tile(17) + 2.8*tile(38) + 3.6*grain
Image.fromarray(pile.clip(145,230).astype('uint8')).convert('RGB').save(root/'tournament-pile.webp',quality=85,method=6)
