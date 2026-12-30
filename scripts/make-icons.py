"""Generate the PWA icons (truck + GPS pin) with Pillow."""
from PIL import Image, ImageDraw

BG = (16, 35, 61, 255)
AMBER = (242, 182, 50, 255)
GREEN = (76, 195, 138, 255)


def draw_icon(size: int, maskable: bool, rounded: bool) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded and not maskable:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=BG)
    else:
        d.rectangle([0, 0, s, s], fill=BG)
    # Content box, shrunk for maskable safe zone.
    inset = 0.2 if maskable else 0.12
    x0, y0 = s * inset, s * inset
    w = s * (1 - 2 * inset)
    lw = max(2, int(w * 0.06))

    def p(fx, fy):
        return (x0 + fx * w, y0 + fy * w)

    # Truck body
    d.line([p(0.05, 0.72), p(0.05, 0.38), p(0.55, 0.38), p(0.55, 0.72)], fill=AMBER, width=lw, joint="curve")
    d.line([p(0.55, 0.50), p(0.74, 0.50), p(0.92, 0.64), p(0.92, 0.72), p(0.55, 0.72)], fill=AMBER, width=lw, joint="curve")
    d.line([p(0.05, 0.72), p(0.92, 0.72)], fill=AMBER, width=lw)
    for cx in (0.24, 0.76):
        r = w * 0.08
        c = p(cx, 0.78)
        d.ellipse([c[0] - r, c[1] - r, c[0] + r, c[1] + r], fill=BG, outline=AMBER, width=lw)
    # GPS pin
    pc = p(0.5, 0.16)
    r = w * 0.12
    d.ellipse([pc[0] - r, pc[1] - r, pc[0] + r, pc[1] + r], fill=GREEN)
    d.polygon([(pc[0] - r * 0.8, pc[1] + r * 0.55), (pc[0] + r * 0.8, pc[1] + r * 0.55), (pc[0], pc[1] + r * 1.9)], fill=GREEN)
    hr = r * 0.38
    d.ellipse([pc[0] - hr, pc[1] - hr, pc[0] + hr, pc[1] + hr], fill=BG)
    return img.resize((size, size), Image.LANCZOS)


draw_icon(192, False, True).save("public/icon-192.png")
draw_icon(512, False, True).save("public/icon-512.png")
draw_icon(512, True, False).save("public/icon-maskable-512.png")
draw_icon(180, False, True).save("public/apple-touch-icon.png")
print("icons written")
