import os
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = r'C:\Users\rupab\AppData\Local\Temp\claude\E--CS2-HUN-DC-BOT\59c7d958-caeb-4aa3-aef5-70160e40ffb0\images\4.jpg'
img = cv2.imread(SRC)

# Csak a betűk (sötét és fehér körvonal) és a környező élsimítás kerül a maszkba, a többi kép érintetlen marad.
x0, y0, x1, y1 = 1560, 494, 1934, 590
region = img[y0:y1, x0:x1]
b, g, r = [region[..., i].astype(np.int32) for i in range(3)]
orange_dist = np.abs(b - 24) + np.abs(g - 135) + np.abs(r - 227)
letters = (orange_dist > 40).astype(np.uint8) * 255
letters = cv2.dilate(letters, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
mask = np.zeros(img.shape[:2], np.uint8)
mask[y0:y1, x0:x1] = letters
print('maszk pixelek:', int((mask > 0).sum()))

out = cv2.inpaint(img, mask, 6, cv2.INPAINT_TELEA)
# A kitöltött részt még tovább simítjuk (a JPEG-gyűrű halvány betűfantomjai eltűnnek), a széle lágyan megy át.
soft = cv2.GaussianBlur(out, (0, 0), 7)
wide = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
weight = cv2.GaussianBlur((wide > 0).astype(np.float32), (0, 0), 6)[..., None]
out = (out.astype(np.float32) * (1 - weight) + soft.astype(np.float32) * weight).astype(np.uint8)
cv2.imwrite(os.path.join(HERE, 'cover-clean.png'), out)
cv2.imwrite(os.path.join(HERE, 'cover-clean.jpg'), out, [cv2.IMWRITE_JPEG_QUALITY, 95])
crop = out[440:660, 1480:2000]
cv2.imwrite(os.path.join(HERE, 'logo-after.png'), cv2.resize(crop, None, fx=2, fy=2, interpolation=cv2.INTER_NEAREST))
print('kész')
