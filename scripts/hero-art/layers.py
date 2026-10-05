"""A kulcsgrafikából két külön réteget (CT, T) és egy karakterek nélküli hátteret („plate”) készít.
Bemenet: cover-clean.png (2000x1125, felirat nélkül), mask0.png. Kimenet: website/public/img/hero/{ct,t,plate}.webp + layout.json"""
import json
import os
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = r'E:\CS2 HUN DC BOT\website\public\img\hero'
os.makedirs(OUT, exist_ok=True)
SCALE = 2  # a rétegeket 2x felbontásban mentjük (4K-n is éles élek)

img = cv2.imread(os.path.join(HERE, 'cover-clean.png'))
h, w = img.shape[:2]
duo = cv2.imread(os.path.join(HERE, 'mask0.png'), cv2.IMREAD_GRAYSCALE)

# --- 0) háttér-„zsebek” kivétele a maszkból (a lábak közötti és a kar melletti narancs rész) -------------------------------
b0, g0, r0 = [img[..., i].astype(np.int32) for i in range(3)]
bg_orange = ((np.abs(r0 - 227) < 22) & (np.abs(g0 - 135) < 22) & (np.abs(b0 - 24) < 30)).astype(np.uint8) * 255
bg_orange = cv2.bitwise_and(bg_orange, duo)
n_o, lab_o, st_o, _ = cv2.connectedComponentsWithStats(bg_orange, connectivity=8)
wedge = np.zeros_like(duo)
for i in range(1, n_o):
    if st_o[i, cv2.CC_STAT_AREA] > 3000:
        wedge[lab_o == i] = 255
wedge = cv2.dilate(wedge, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
duo = cv2.bitwise_and(duo, cv2.bitwise_not(wedge))
# A V<0.66 küszöb kicsit kijjebb húzza a szélt, mint a valódi (50%-os) határ: 1 pixellel visszahúzzuk (nincs sötét udvar a rajz körül).
duo_full = duo.copy()
duo = cv2.erode(duo, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))

# --- 1) a varrat: sima görbe a két karakter között -------------------------------------------------------------------------
pts = np.array([(440, 1030), (470, 1048), (520, 1056), (570, 1062), (650, 1068), (740, 1074), (820, 1092),
                (900, 1100), (1010, 1094), (1125, 1090)], float)
ys_all = np.arange(h, dtype=float)
seam_x = np.interp(ys_all, pts[:, 0], pts[:, 1])
seam_x[ys_all < 440] = 1025
seam_x = cv2.GaussianBlur(seam_x.reshape(-1, 1).astype(np.float32), (1, 0), 18).ravel()
xx, yy = np.meshgrid(np.arange(w), np.arange(h))
left = (xx < seam_x[:, None]).astype(np.uint8) * 255
ct_mask = cv2.bitwise_and(duo, left)
t_vis = cv2.bitwise_and(duo, cv2.bitwise_not(left))

# A T takarásban lévő bal széle: sima, lekerekített folytatás a CT mögött (szétnyíláskor ez látszik).
ramp = np.clip((ys_all - 450) / 110.0, 0, 1)
depth = (ramp * 110)  # px
ext = ((xx >= (seam_x - depth)[:, None]) & (xx < seam_x[:, None]) & (yy >= 440)).astype(np.uint8) * 255
t_mask = cv2.bitwise_or(t_vis, cv2.bitwise_and(ext, cv2.dilate(duo, np.ones((3, 3), np.uint8))))
# lekerekítés: elmosás + küszöb
soft = cv2.GaussianBlur(t_mask.astype(np.float32) / 255, (0, 0), 9)
t_mask = (soft > 0.5).astype(np.uint8) * 255
t_mask = cv2.bitwise_or(t_mask, cv2.bitwise_and(t_vis, t_vis))  # a látható rész pontosan marad
# a CT jobb széle is legyen lekerekített (varrat mentén)
soft_ct = cv2.GaussianBlur(ct_mask.astype(np.float32) / 255, (0, 0), 3)
ct_mask = (soft_ct > 0.5).astype(np.uint8) * 255

# --- 2) szín: a szélek „háttér-szennyeződésének” eltávolítása ---------------------------------------------------------------
def clean_rgb(mask):
    inner = cv2.erode(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))
    band = cv2.subtract(mask, inner)
    return cv2.inpaint(img, band, 4, cv2.INPAINT_TELEA)

rgb_ct = clean_rgb(ct_mask)
rgb_t = clean_rgb(t_mask)

# A T takarásban lévő része: a varrat melletti sötét szín folytatása (nem a CT pixelei).
t_color_seed = cv2.mean(img, mask=cv2.erode(t_vis, np.ones((9, 9), np.uint8)))[:3]
extra_area = cv2.bitwise_and(t_mask, cv2.bitwise_not(t_vis))
dark = (np.array(t_color_seed) * 0.4).astype(np.uint8)
rgb_t[extra_area > 0] = dark
# a láthatatlan folytatás és a látható rész találkozásánál lágy átmenet
blend_zone = cv2.dilate(extra_area, np.ones((15, 15), np.uint8))
blur_rgb = cv2.GaussianBlur(rgb_t, (0, 0), 5)
rgb_t[blend_zone > 0] = blur_rgb[blend_zone > 0]

# --- 3) a CT szemüvege: narancs -> hideg kék (a T marad narancs: tűz kontra jég) ----------------------------------------------
hsv = cv2.cvtColor(rgb_ct, cv2.COLOR_BGR2HSV)
region = np.zeros((h, w), bool)
region[270:360, 640:860] = True
hue, sat, val = hsv[..., 0], hsv[..., 1], hsv[..., 2]
orange = region & (sat > 120) & (val > 150) & (hue < 25)
hsv[..., 0][orange] = 98
hsv[..., 2][orange] = np.minimum(255, val[orange] * 1.05)
rgb_ct = cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)

# --- 4) kivágás, 2x nagyítás, sima alfa ----------------------------------------------------------------------------------------
def smooth01(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)

# A mesterséges (varrat melletti) széleken lágy áttűnés: a T bal és a CT jobb széle sötétbe olvad, nem látszik egyenes vágásnak.
# A T áttűnése a külső 55%-ban zajlik, a belső 45% már teljesen átlátszatlan; a CT áttűnése pontosan ezen a belső sávon belül van,
# így a kettő együtt (zárt állapotban) nem enged át a hátterből világos csíkot.
t_fade = np.where((yy >= 440) & (depth[:, None] > 1),
                  smooth01((xx - (seam_x - depth)[:, None]) / np.maximum(depth[:, None] * 0.55, 1e-3)), 1.0).astype(np.float32)
ct_w = depth * 0.45
ct_fade = np.where((yy >= 440) & (ct_w[:, None] > 1),
                   smooth01((seam_x[:, None] - xx) / np.maximum(ct_w[:, None], 1e-3)), 1.0).astype(np.float32)


def make_layer(rgb, mask, name, fade=None):
    ys, xs = np.where(mask > 0)
    m = 14
    x0, y0 = max(0, xs.min() - m), max(0, ys.min() - m)
    x1, y1 = min(w, xs.max() + m), min(h, ys.max() + m)
    rgb_c = rgb[y0:y1, x0:x1]
    # Sima kontúr: a bináris maszk lépcsőit elmossuk, nagyítás után újra elmossuk, majd lágy küszöböt alkalmazunk.
    a = cv2.GaussianBlur(mask[y0:y1, x0:x1].astype(np.float32) / 255, (0, 0), 1.5)
    big_rgb = cv2.resize(rgb_c, None, fx=SCALE, fy=SCALE, interpolation=cv2.INTER_CUBIC)
    big_a = cv2.resize(a, None, fx=SCALE, fy=SCALE, interpolation=cv2.INTER_CUBIC)
    big_a = cv2.GaussianBlur(big_a, (0, 0), 1.2)
    t = np.clip((big_a - 0.36) / 0.28, 0, 1)
    big_a = t * t * (3 - 2 * t)
    if fade is not None:
        big_a = big_a * cv2.resize(fade[y0:y1, x0:x1], (big_a.shape[1], big_a.shape[0]), interpolation=cv2.INTER_LINEAR)
    blur = cv2.GaussianBlur(big_rgb, (0, 0), 1.4)
    big_rgb = cv2.addWeighted(big_rgb, 1.25, blur, -0.25, 0)
    rgba = np.dstack([big_rgb, (np.clip(big_a, 0, 1) * 255).astype(np.uint8)])
    cv2.imwrite(os.path.join(OUT, name), rgba, [cv2.IMWRITE_WEBP_QUALITY, 94])
    print(name, rgba.shape[1], 'x', rgba.shape[0], round(os.path.getsize(os.path.join(OUT, name)) / 1024), 'KB')
    return {'x': int(x0), 'y': int(y0), 'w': int(x1 - x0), 'h': int(y1 - y0)}

layout = {'frame': {'w': w, 'h': h}}
layout['ct'] = make_layer(rgb_ct, ct_mask, 'ct.webp', ct_fade)
layout['t'] = make_layer(rgb_t, t_mask, 't.webp', t_fade)

# --- 5) a karakterek nélküli háttér (plate) -------------------------------------------------------------------------------------
slope = (1162 - 1421) / 905.0
icpt = 1421.0
layout['boundary'] = {'slope': float(slope), 'intercept': float(icpt)}
# a sima szürke színe: a vonalkázott területen a világosabb (vonalak közötti) érték
gray_pix = img[60:200, 40:300].reshape(-1, 3)
gray = np.percentile(gray_pix, 85, axis=0)
orange = np.median(img[500:620, 1560:1900].reshape(-1, 3), axis=0)
print('szürke', gray, 'narancs', orange)

# Bő, engedékeny maszk: a vékony részek (fülhallgató-vezeték, gallérhegyek) is bekerülnek.
b1, g1, r1 = [img[..., i].astype(np.float32) / 255 for i in range(3)]
vmax = np.maximum(np.maximum(r1, g1), b1)
loose = (vmax < 0.5).astype(np.uint8) * 255  # a vonalkázás (V ~0,6-0,75) megmarad, csak a sötét részek kerülnek a maszkba
x_lo, x_hi, y_lo = 250, 1480, 100
region_mask = np.zeros_like(loose)
region_mask[y_lo:, x_lo:x_hi] = 255
loose = cv2.bitwise_and(loose, region_mask)
cover = cv2.dilate(cv2.bitwise_or(loose, duo_full), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19)))

edge = np.clip((xx - (slope * yy + icpt)) / 2.0 + 0.5, 0, 1)[..., None]
fill = (gray[None, None, :] * (1 - edge) + orange[None, None, :] * edge).astype(np.float32)
wgt = cv2.GaussianBlur((cover > 0).astype(np.float32), (0, 0), 5)[..., None]
plate = (img.astype(np.float32) * (1 - wgt) + fill * wgt).astype(np.uint8)
cv2.imwrite(os.path.join(OUT, 'plate.webp'), plate, [cv2.IMWRITE_WEBP_QUALITY, 92])
cv2.imwrite(os.path.join(HERE, 'plate-preview.png'), plate)
print('plate', round(os.path.getsize(os.path.join(OUT, 'plate.webp')) / 1024), 'KB')

# --- ellenőrző képek ---------------------------------------------------------------------------------------------------------------
def paste_shift(base, layer_path, box, dx):
    layer = cv2.imread(layer_path, cv2.IMREAD_UNCHANGED)
    layer = cv2.resize(layer, (box['w'], box['h']), interpolation=cv2.INTER_AREA)
    a = layer[..., 3:4].astype(np.float32) / 255
    x0 = box['x'] + dx
    y0 = box['y']
    xs0, xs1 = max(0, x0), min(w, x0 + box['w'])
    lx0 = xs0 - x0
    region = base[y0:y0 + box['h'], xs0:xs1].astype(np.float32)
    lay = layer[:, lx0:lx0 + (xs1 - xs0), :3]
    al = a[:, lx0:lx0 + (xs1 - xs0)]
    base[y0:y0 + box['h'], xs0:xs1] = (region * (1 - al) + lay * al).astype(np.uint8)

for name, dx_t, dx_ct in (('recomp.jpg', 0, 0), ('separated.jpg', 330, -260)):
    canvas = plate.copy()
    paste_shift(canvas, os.path.join(OUT, 't.webp'), layout['t'], dx_t)
    paste_shift(canvas, os.path.join(OUT, 'ct.webp'), layout['ct'], dx_ct)
    cv2.imwrite(os.path.join(HERE, name), canvas, [cv2.IMWRITE_JPEG_QUALITY, 92])

with open(os.path.join(OUT, 'layout.json'), 'w') as fh:
    json.dump(layout, fh, indent=1)
print(layout)
