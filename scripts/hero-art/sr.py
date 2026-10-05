import os
import sys
import time
import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = r'E:\CS2 HUN DC BOT\assets\branding\cs2\web'


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def process(src_name, out_name, native_scale, target_h):
    img = cv2.imread(os.path.join(SRC, src_name), cv2.IMREAD_UNCHANGED)  # BGRA
    h, w = img.shape[:2]
    # A forrás 2x-esre nagyított Steam-kivágat: visszaállunk a valódi felbontásra, és onnan nagyítunk tanult módszerrel.
    nw, nh = int(w / native_scale), int(h / native_scale)
    small = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)
    bgr = small[..., :3]
    alpha = small[..., 3]
    # Az átlátszó részek színét a szomszédokból töltjük ki, hogy ne szivárogjon sötét perem a nagyításkor.
    hole = (alpha < 12).astype(np.uint8) * 255
    bgr = cv2.inpaint(bgr, hole, 3, cv2.INPAINT_TELEA)

    sr = cv2.dnn_superres.DnnSuperResImpl_create()
    sr.readModel(os.path.join(HERE, 'EDSR_x4.pb'))
    sr.setModel('edsr', 4)
    t = time.time()
    big = sr.upsample(bgr)
    print('EDSR', big.shape, round(time.time() - t, 1), 's')

    a = cv2.resize(alpha, (big.shape[1], big.shape[0]), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255
    a = cv2.GaussianBlur(a, (0, 0), 2.2)
    a = smoothstep(0.38, 0.62, a)

    scale = target_h / big.shape[0]
    size = (int(big.shape[1] * scale), target_h)
    bgr_out = cv2.resize(big, size, interpolation=cv2.INTER_AREA)
    a_out = cv2.resize(a, size, interpolation=cv2.INTER_AREA)
    # Enyhe élesítés a kicsinyítés után.
    blur = cv2.GaussianBlur(bgr_out, (0, 0), 1.2)
    bgr_out = cv2.addWeighted(bgr_out, 1.35, blur, -0.35, 0)
    rgba = np.dstack([bgr_out, (a_out * 255).astype(np.uint8)])
    cv2.imwrite(os.path.join(HERE, out_name), rgba, [cv2.IMWRITE_WEBP_QUALITY, 92])
    print('kész', out_name, rgba.shape)


if __name__ == '__main__':
    which = sys.argv[1] if len(sys.argv) > 1 else 'both'
    if which in ('t', 'both'):
        process('ugynok-t.png', 'sr-t.webp', 2.0, 1500)
    if which in ('ct', 'both'):
        process('ugynok-ct.png', 'sr-ct.webp', 2.0, 1400)
