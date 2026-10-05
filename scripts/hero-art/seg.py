import os
import sys
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = r'C:\Users\rupab\AppData\Local\Temp\claude\E--CS2-HUN-DC-BOT\59c7d958-caeb-4aa3-aef5-70160e40ffb0\images\4.jpg'

img = cv2.imread(SRC)  # BGR
h, w = img.shape[:2]
b, g, r = [img[..., i].astype(np.float32) / 255 for i in range(3)]
v = np.maximum(np.maximum(r, g), b)

# 1) sötét sziluett: a háttér (szürke, narancs) mindig világosabb, mint a sziluett
mask = (v < 0.66).astype(np.uint8) * 255
# vékony vonalak (szürke vonalkázás) kiszűrése
mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))

# 2) a háttérrel nem összefüggő rész = belül; a lyukak (narancs szemüveg, sapka) kitöltése
inv = cv2.bitwise_not(mask)
flood = inv.copy()
ff_mask = np.zeros((h + 2, w + 2), np.uint8)
cv2.floodFill(flood, ff_mask, (0, 0), 0)
holes = flood  # a háttérrel nem összefüggő 255-ös részek = lyukak
mask = cv2.bitwise_or(mask, holes)

# 3) csak a két nagy összefüggő rész marad
n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
keep = np.zeros_like(mask)
areas = sorted([(stats[i, cv2.CC_STAT_AREA], i) for i in range(1, n)], reverse=True)
print('komponensek:', areas[:6])
for area, i in areas[:2]:
    if area > 20000:
        keep[labels == i] = 255
mask = keep

cv2.imwrite(os.path.join(HERE, 'mask0.png'), mask)
ys, xs = np.where(mask > 0)
print('befoglaló:', xs.min(), ys.min(), xs.max(), ys.max())
# ellenőrző kép: maszk pirosan a forráson
vis = img.copy()
vis[mask > 0] = (vis[mask > 0] * 0.4 + np.array([0, 0, 255]) * 0.6).astype(np.uint8)
cv2.imwrite(os.path.join(HERE, 'mask-vis.jpg'), vis)
