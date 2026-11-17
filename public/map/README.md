# Карта-подложка

| Файл | Назначение |
|------|------------|
| `map.webp` | Подложка: `Файлы/Карта/map.jpg` → **5120×2976**, без обрезки, **WebP lossless** |

Калибровка: детект на полном `map.jpg` → якоря на `map.webp` → TPS + gutter-колонки по краям изображения (левый край не обрезается).

## Пересборка картинки

```bash
python3 - <<'PY'
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
im = Image.open('Файлы/Карта/map.jpg').convert('RGB')
w, h = im.size
long = 5120
nw, nh = (long, round(h * long / w)) if w >= h else (round(w * long / h), long)
out = im.resize((nw, nh), Image.Resampling.LANCZOS)
out.save('public/map/map.webp', 'WEBP', lossless=True, method=6)
print(out.size)
PY
```

## Пересборка калибровки

```bash
python3 scripts/bake-hex-calib.py
```

После bake: bump storage / `map.webp?v=` в `storage.ts` и `mapImage.ts`.
