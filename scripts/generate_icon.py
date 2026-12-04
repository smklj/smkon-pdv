from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "build"
OUT.mkdir(parents=True, exist_ok=True)
SIZE = 1024

# Render a transparent squircle with a restrained navy gradient.
mask = Image.new("L", (SIZE, SIZE), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle((36, 36, 988, 988), radius=260, fill=255)

gradient = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
pixels = gradient.load()
for y in range(SIZE):
    for x in range(SIZE):
        t = min(1.0, max(0.0, (x / SIZE * 0.42) + (y / SIZE * 0.58)))
        start = (23, 38, 63)
        end = (8, 13, 25)
        pixels[x, y] = tuple(round(start[i] * (1 - t) + end[i] * t) for i in range(3)) + (255,)
gradient.putalpha(mask)

draw = ImageDraw.Draw(gradient)
draw.rounded_rectangle((36, 36, 988, 988), radius=260, outline=(143, 166, 195, 100), width=12)
draw.line((170, 180, 854, 180), fill=(255, 255, 255, 18), width=8)

font_candidates = [
    Path("C:/Windows/Fonts/arialbd.ttf"),
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
]
font_path = next((p for p in font_candidates if p.exists()), None)
font = ImageFont.truetype(str(font_path), 282) if font_path else ImageFont.load_default()
draw.text((512, 520), "SMK", font=font, fill=(255, 255, 255, 255), anchor="mm", stroke_width=0)

png_path = OUT / "icon.png"
ico_path = OUT / "icon.ico"
gradient.save(png_path, format="PNG", optimize=True)
gradient.save(ico_path, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

# Verify that the Windows icon contains every requested image size.
check = Image.open(ico_path)
required = {(16,16), (24,24), (32,32), (48,48), (64,64), (128,128), (256,256)}
actual = set(check.ico.sizes())
missing = required - actual
if missing:
    raise SystemExit(f"Ícone ICO incompleto; faltando: {sorted(missing)}")
print(f"Ícones gerados: {png_path} e {ico_path}; tamanhos: {sorted(actual)}")
