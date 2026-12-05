"""Writes a small CBCT test phantom: 64 uncompressed 16 bit DICOM slices of 128 x 128, 0.4 mm voxels.
It is made of geometric shapes (a U shaped "jaw", ten cylinders as "teeth", a dark "canal" on each side). It is NOT a patient and is labelled TEST PHANTOM.
Use: python3 scripts/make-phantom-cbct.py   (writes into server/sample-media/cbct-phantom/)
     python3 scripts/make-phantom-cbct.py --canal-truth   (writes nothing; prints the true centre line of the two canals in mm, for checking the automatic canal attempt)
Needs numpy only. The DICOM files are written by hand, with no outside DICOM library."""
import os, struct
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'server', 'sample-media', 'cbct-phantom')
N, SLICES, MM = 128, 64, 0.4
AIR, SOFT, BONE, TOOTH, CANAL = 0, 300, 1400, 2600, 120

def arch_points(step=0.5):
    """The centre line of the U: two straight legs joined by a half circle at the front. Units are voxels."""
    cx, cy, r = 64.0, 60.0, 34.0
    left = [(cx - r, y) for y in np.arange(18, cy, step)]
    front = [(cx - r * np.cos(a), cy + r * np.sin(a)) for a in np.arange(0, np.pi, step / r)]
    right = [(cx + r, y) for y in np.arange(cy, 18, -step)]
    return np.array(left + front + right)

def volume():
    rng = np.random.default_rng(7)                      # fixed seed: the same phantom every time
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    line = arch_points()
    dist = np.min(np.hypot(xx[..., None] - line[:, 0], yy[..., None] - line[:, 1]), axis=2)    # distance of every pixel to the centre line
    head = ((xx - 64) / 56) ** 2 + ((yy - 58) / 54) ** 2 <= 1
    teeth = line[np.linspace(40, len(line) - 41, 10).astype(int)]
    legs = [p for p in line if p[1] < 56]                # the canal runs in the two straight legs only
    canal = np.min(np.hypot(xx[..., None] - np.array(legs)[:, 0], yy[..., None] - np.array(legs)[:, 1]), axis=2)
    vol = np.zeros((SLICES, N, N), np.float32)
    for k in range(SLICES):
        s = np.where(head, SOFT, AIR).astype(np.float32)
        if 10 <= k <= 44: s[dist < 7] = BONE                                      # body of the jaw
        if 16 <= k <= 22: s[(canal < 1.8) & (dist < 7)] = CANAL                   # nerve canal inside the bone
        if 30 <= k <= 56:                                                         # teeth: roots in the bone, crowns above it
            for tx, ty in teeth: s[np.hypot(xx - tx, yy - ty) < (2.2 if k < 44 else 3.4)] = TOOTH
        vol[k] = s + rng.normal(0, 18, s.shape) * head
    vol = vol[:, ::-1, :]                               # front of the jaw towards the top of each slice, as a real scan is stored
    return np.clip(vol, 0, 4095).astype('<u2')

def el(group, element, vr, value):
    """One DICOM data element, explicit VR little endian. Values are padded to an even length as the standard asks."""
    if isinstance(value, str): value = value.encode('ascii')
    if len(value) % 2: value += b'\0' if vr == 'UI' else b' '
    head = struct.pack('<HH', group, element) + vr.encode()
    return head + (b'\0\0' + struct.pack('<I', len(value)) if vr in ('OB', 'OW', 'UN', 'SQ') else struct.pack('<H', len(value))) + value

US = lambda v: struct.pack('<H', v)
ROOT = '2.25.3141592653589793238462643383'      # a made up identifier root for this phantom
def write(path, pixels, k):
    sop, uid = '1.2.840.10008.5.1.4.1.1.2', f'{ROOT}.{k + 1}'     # CT Image Storage
    meta = el(2, 1, 'OB', b'\0\1') + el(2, 2, 'UI', sop) + el(2, 3, 'UI', uid) + el(2, 0x10, 'UI', '1.2.840.10008.1.2.1') + el(2, 0x12, 'UI', ROOT + '.0')
    data = b''.join([
        el(8, 0x16, 'UI', sop), el(8, 0x18, 'UI', uid), el(8, 0x60, 'CS', 'CT'), el(8, 0x103E, 'LO', 'CBCT test phantom, geometric shapes'),
        el(0x10, 0x10, 'PN', 'TEST PHANTOM'), el(0x10, 0x20, 'LO', 'PHANTOM'),
        el(0x18, 0x50, 'DS', f'{MM}'),
        el(0x20, 0x0D, 'UI', ROOT + '.100'), el(0x20, 0x0E, 'UI', ROOT + '.200'), el(0x20, 0x13, 'IS', str(k + 1)),
        el(0x20, 0x32, 'DS', f'0\\0\\{k * MM:.1f}'), el(0x20, 0x37, 'DS', '1\\0\\0\\0\\1\\0'),
        el(0x28, 2, 'US', US(1)), el(0x28, 4, 'CS', 'MONOCHROME2'), el(0x28, 0x10, 'US', US(N)), el(0x28, 0x11, 'US', US(N)), el(0x28, 0x30, 'DS', f'{MM}\\{MM}'),
        el(0x28, 0x100, 'US', US(16)), el(0x28, 0x101, 'US', US(12)), el(0x28, 0x102, 'US', US(11)), el(0x28, 0x103, 'US', US(0)),
        el(0x28, 0x1050, 'DS', '1300'), el(0x28, 0x1051, 'DS', '2800'), el(0x28, 0x1052, 'DS', '0'), el(0x28, 0x1053, 'DS', '1'),
        el(0x7FE0, 0x10, 'OW', pixels.tobytes()),
    ])
    with open(path, 'wb') as f: f.write(b'\0' * 128 + b'DICM' + el(2, 0, 'UL', struct.pack('<I', len(meta))) + meta + data)

def canal_truth():
    """The true centre line of the two canals in mm of the scan's grid (after the flip in y), as volume() makes them: the legs of the arch, slices 16 to 22."""
    import json
    legs = [p for p in arch_points() if p[1] < 56]; out = []
    for side, x in (('left', 64.0 - 34.0), ('right', 64.0 + 34.0)):
        ys = [N - 1 - p[1] for p in legs if p[0] == x]
        out.append({'side': side, 'x_mm': round(x * MM, 2), 'y_from_mm': round(min(ys) * MM, 2), 'y_to_mm': round(max(ys) * MM, 2), 'z_mm': round(19 * MM, 2),
                    'width_mm': round(3 * MM, 2), 'height_mm': round(7 * MM, 2)})   # 3 voxels across (centres within 1.8 voxels of the leg line), 7 slices high
    print(json.dumps({'voxel_mm': MM, 'canals': out}))

if __name__ == '__main__' and '--canal-truth' in os.sys.argv:
    canal_truth()
elif __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True); v = volume()
    for k in range(SLICES): write(os.path.join(OUT, f'phantom-{k + 1:03d}.dcm'), v[k], k)
    print(f'{SLICES} slices written to {os.path.normpath(OUT)}, {sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024} KB')
