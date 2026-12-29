from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "public" / "branding" / "app-icon.webp"
OUT = ROOT / "build"
OUT.mkdir(parents=True, exist_ok=True)

if not SOURCE.exists():
    raise SystemExit(f"Ícone oficial não encontrado: {SOURCE}")

icon = Image.open(SOURCE).convert("RGBA")
if icon.width != icon.height:
    side = min(icon.size)
    left = (icon.width - side) // 2
    top = (icon.height - side) // 2
    icon = icon.crop((left, top, left + side, top + side))

favicon_dir = ROOT / "public" / "branding"
icon.resize((64, 64), Image.Resampling.LANCZOS).save(favicon_dir / "favicon.png", format="PNG", optimize=True)

icon = icon.resize((256, 256), Image.Resampling.LANCZOS)
icon.save(OUT / "icon.png", format="PNG", optimize=True)
icon.save(OUT / "icon.ico", format="ICO",
          sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])

check = Image.open(OUT / "icon.ico")
required = {(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)}
if required - set(check.ico.sizes()):
    raise SystemExit(f"ICO incompleto: {sorted(required - set(check.ico.sizes()))}")
print(f"Ícone SMKON gerado a partir de {SOURCE}")
