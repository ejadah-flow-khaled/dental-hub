"""Builds every Dental Hub brand file from one description: the tooth mark, the English and Arabic logos, the app icon and the favicon.
The artwork is drawn here (own work). The wordmarks are the bundled IBM Plex fonts (OFL 1.1) turned into outlines, so the SVG files need no installed font.
Run from the project folder:  python3 scripts/make-brand.py     (needs: pip install fonttools brotli uharfbuzz playwright)"""
import os, sys
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "public", "brand")
FONTS = os.path.join(ROOT, "node_modules", "@fontsource")
TEAL, TEAL_BRIGHT, TEAL_DEEP, INK, WHITE, MINT = "#0F766E", "#14A79A", "#0B5750", "#16202A", "#FFFFFF", "#BFE9E3"

# The mark: one tooth outline on a 64 unit grid, mirrored on the middle line, and a second tone on its right half. Two halves that meet in the middle: the hub.
TOOTH = ("M32 14.6 C29.6 14.6 27 10.8 21.6 10.8 C15 10.8 10.4 15.6 10.4 22.4 C10.4 28.2 12.8 32 14.2 37.6 C15.8 44 16 54.2 20.8 54.2 C24.6 54.2 24.8 47.4 26.2 42.2 C27.2 38.6 29.4 36.8 32 36.8 "
         "C34.6 36.8 36.8 38.6 37.8 42.2 C39.2 47.4 39.4 54.2 43.2 54.2 C48 54.2 48.2 44 49.8 37.6 C51.2 32 53.6 28.2 53.6 22.4 C53.6 15.6 49 10.8 42.4 10.8 C37 10.8 34.4 14.6 32 14.6 Z")
HALF = "M32 0 C36.5 10 27.5 24 32 36 L32 64 L64 64 L64 0 Z"
BOX = (5, 5.5, 54, 54)   # the square that holds the tooth with even margins

def tooth(a, b, cid="t"):
    return f'<defs><clipPath id="{cid}"><path d="{TOOTH}"/></clipPath></defs><path d="{TOOTH}" fill="{a}"/><path clip-path="url(#{cid})" d="{HALF}" fill="{b}"/>'
def mark(a, b):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{BOX[0]} {BOX[1]} {BOX[2]} {BOX[3]}" role="img" aria-label="Dental Hub">{tooth(a, b)}</svg>\n'
def tile(size=512, radius=112):
    k = size * 0.74 / BOX[2]; off = (size - BOX[2] * k) / 2
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" role="img" aria-label="Dental Hub"><rect width="{size}" height="{size}" rx="{radius}" fill="{TEAL}"/><g transform="translate({off - BOX[0] * k:.2f} {off - BOX[1] * k:.2f}) scale({k:.4f})">{tooth(WHITE, MINT)}</g></svg>\n'

def outline(font_file, text, size, rtl=False, tracking=0.0):
    """Shapes the text (Arabic letters join correctly) and returns its outline as SVG path data, with its width, for the given size in px. Baseline at y = 0."""
    path = os.path.join(FONTS, font_file); tt = TTFont(path); glyphs = tt.getGlyphSet(); order = tt.getGlyphOrder(); upem = tt["head"].unitsPerEm; k = size / upem
    tt.flavor = None; tmp = "/tmp/_brand_font.ttf"; tt.save(tmp)
    face = hb.Face(open(tmp, "rb").read()); font = hb.Font(face); buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties()
    if rtl: buf.direction, buf.script, buf.language = "rtl", "Arab", "ar"
    hb.shape(font, buf, {"kern": True, "liga": True}); x = 0.0; pen = SVGPathPen(glyphs, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip("."))
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        glyphs[order[info.codepoint]].draw(TransformPen(pen, (k, 0, 0, -k, (x + pos.x_offset) * k, -pos.y_offset * k))); x += pos.x_advance + tracking * upem
    return pen.getCommands(), (x - tracking * upem) * k

def logo(lang, dark=False):
    """Mark and name on one line. English: mark on the left. Arabic: mark on the right, the name reads right to left."""
    H, M, GAP = 64, 52, 14; ink, accent = (WHITE, MINT) if dark else (INK, TEAL); a, b = (WHITE, MINT) if dark else (TEAL, TEAL_BRIGHT)
    if lang == "en": words = [outline("ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2", w, 31, tracking=-0.012) for w in ("Dental", "Hub")]; space, base = 9, 43.2
    else: words = [outline("ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-600-normal.woff2", w, 32, rtl=True) for w in ("دنتال", "هب")]; space, base = 10, 42.6
    text_w = words[0][1] + space + words[1][1]; W = round(M + GAP + text_w + 4); k = M / BOX[2]; my = (H - M) / 2
    if lang == "en": mx, x1, x2 = 0, M + GAP, M + GAP + words[0][1] + space
    else: mx, x1, x2 = W - M, W - M - GAP - words[0][1], W - M - GAP - words[0][1] - space - words[1][1]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="{"Dental Hub" if lang == "en" else "دنتال هب"}">'
            f'<g transform="translate({mx - BOX[0] * k:.2f} {my - BOX[1] * k:.2f}) scale({k:.4f})">{tooth(a, b)}</g>'
            f'<path transform="translate({x1:.2f} {base})" d="{words[0][0]}" fill="{ink}"/><path transform="translate({x2:.2f} {base})" d="{words[1][0]}" fill="{accent}"/></svg>\n'), W, H

def write(name, text, folder=OUT):
    with open(os.path.join(folder, name), "w", encoding="utf-8") as f: f.write(text)

if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    write("mark.svg", mark(TEAL, TEAL_BRIGHT)); write("mark-white.svg", mark(WHITE, MINT)); write("app-icon.svg", tile()); write("favicon.svg", tile(64, 14)); write("favicon.svg", tile(64, 14), os.path.join(ROOT, "web", "public"))
    sizes = {}
    for lang in ("en", "ar"):
        for dark in (False, True): s, w, h = logo(lang, dark); write(f"logo-{lang}{'-white' if dark else ''}.svg", s); sizes[lang] = (w, h)
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch()
        def png(svg, out, w, h, scale=1):
            pg = b.new_page(viewport={"width": w, "height": h}, device_scale_factor=scale); pg.goto("file://" + os.path.join(OUT, svg)); pg.screenshot(path=out, omit_background=True, clip={"x": 0, "y": 0, "width": w, "height": h}); pg.close()
        # an SVG opened on its own fills the window, so the window size is the picture size
        for svg, out, px in (("app-icon.svg", os.path.join(OUT, "logo-512.png"), 512), ("mark.svg", os.path.join(OUT, "mark-512.png"), 512), ("app-icon.svg", os.path.join(ROOT, "desktop", "app-icon.png"), 1024)): png(svg, out, px, px)
        for lang, (w, h) in sizes.items(): png(f"logo-{lang}.svg", os.path.join(OUT, f"logo-{lang}.png"), w, h, 4)
        b.close()
    print("brand files written to", OUT, sizes)
