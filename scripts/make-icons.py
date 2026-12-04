# Draws the app icons (two speech bubbles) with Pillow.
from PIL import Image, ImageDraw

def icon(size):
    s = size / 512
    img = Image.new("RGB", (size, size), (10, 132, 255))
    d = ImageDraw.Draw(img)
    # back bubble
    d.rounded_rectangle([96 * s, 110 * s, 330 * s, 280 * s], radius=48 * s, fill=(255, 255, 255))
    d.polygon([(140 * s, 270 * s), (120 * s, 330 * s), (200 * s, 275 * s)], fill=(255, 255, 255))
    # front bubble
    d.rounded_rectangle([200 * s, 220 * s, 420 * s, 390 * s], radius=48 * s, fill=(255, 214, 10))
    d.polygon([(370 * s, 380 * s), (392 * s, 440 * s), (320 * s, 385 * s)], fill=(255, 214, 10))
    # lines of text
    for y in (165, 215):
        d.rounded_rectangle([136 * s, y * s, 290 * s, (y + 18) * s], radius=9 * s, fill=(10, 132, 255))
    for y in (275, 325):
        d.rounded_rectangle([240 * s, y * s, 380 * s, (y + 18) * s], radius=9 * s, fill=(29, 29, 31))
    return img

for size, name in [(192, "icon-192.png"), (512, "icon-512.png"), (180, "apple-touch-icon.png")]:
    icon(size).save(f"public/icons/{name}")
print("icons written")
