#!/usr/bin/env python3
"""Optional CBCT segmentation service for Dental Hub (DentalSegmentator, nnU-Net).

STATUS: WRITTEN, NOT TESTED. The build machine could not reach Zenodo (the weights) and has no graphics card, so this file was never run
against the real model. Treat it as the starting point for whoever installs the engine, and test it on a phantom before any patient scan.

What it does: one HTTP call in, one segmentation out. Dental Hub calls POST /segment with the paths of the DICOM slices of one CBCT study
(the files are on the same machine). The service converts them to one volume, runs nnUNetv2_predict, and writes one STL surface per structure
(upper jaw and skull, lower jaw, upper teeth, lower teeth, lower jaw nerve canal). Dental Hub then stores those files in the patient file.
No outside program is shown to the user and nothing leaves the machine.

Install (once, on the clinic server, Python 3.10 or newer; a CUDA graphics card is strongly advised, on a processor one scan can take very long):
  pip install nnunetv2 SimpleITK scikit-image numpy
  download the model zip from the DentalSegmentator record on Zenodo (record 10829675, weights CC BY 4.0 as reported: confirm on the page)
  nnUNetv2_install_pretrained_model_from_zip <the zip>
  set nnUNet_results (and nnUNet_raw, nnUNet_preprocessed) as nnU-Net asks
  python3 scripts/segment_service.py            (listens on 127.0.0.1:8765 only)
  then in server/models/manifest.json set "enabled": true for the service "dentalsegmentator" and restart Dental Hub.
Settings by environment variable: DH_SEG_PORT (8765), DH_NNUNET_DATASET (111, as recalled from the model's instructions: Pending source),
DH_NNUNET_CONFIG (3d_fullres), DH_NNUNET_FOLD (0), DH_SEG_WORK (a folder for temporary files).
"""
import json, os, shutil, struct, subprocess, sys, tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get('DH_SEG_PORT', '8765')); DATASET = os.environ.get('DH_NNUNET_DATASET', '111'); CONFIG = os.environ.get('DH_NNUNET_CONFIG', '3d_fullres'); FOLD = os.environ.get('DH_NNUNET_FOLD', '0')
LABELS = {1: 'upper-jaw-and-skull', 2: 'lower-jaw', 3: 'upper-teeth', 4: 'lower-teeth', 5: 'lower-jaw-nerve-canal'}   # label numbers as described by the model's authors: confirm against dataset.json after install

def gpu():
    try:
        import torch; return bool(torch.cuda.is_available())
    except Exception: return False

def write_stl(path, verts, faces):
    """Binary STL, written by hand so no extra package is needed."""
    with open(path, 'wb') as f:
        f.write(b'Dental Hub segmentation'.ljust(80, b' ')); f.write(struct.pack('<I', len(faces)))
        for a, b, c in faces:
            f.write(struct.pack('<12fH', 0.0, 0.0, 0.0, *verts[a], *verts[b], *verts[c], 0))

def segment(files, engine):
    import numpy as np, SimpleITK as sitk
    from skimage import measure
    if engine != 'dentalsegmentator': raise RuntimeError(f'This service only runs dentalsegmentator, not {engine}')
    work = tempfile.mkdtemp(prefix='dhseg-', dir=os.environ.get('DH_SEG_WORK')); src, inp, out = (os.path.join(work, d) for d in ('dicom', 'in', 'out'))
    for d in (src, inp, out): os.makedirs(d)
    for i, p in enumerate(files): shutil.copyfile(p, os.path.join(src, f'{i:05d}.dcm'))   # Dental Hub stores files without an extension
    reader = sitk.ImageSeriesReader(); names = reader.GetGDCMSeriesFileNames(src)
    if len(names) < 8: raise RuntimeError('These files are not one DICOM series of at least 8 slices')
    reader.SetFileNames(names); vol = reader.Execute(); sitk.WriteImage(vol, os.path.join(inp, 'case_0000.nii.gz'))
    cmd = ['nnUNetv2_predict', '-i', inp, '-o', out, '-d', DATASET, '-c', CONFIG, '-f', FOLD] + ([] if gpu() else ['-device', 'cpu'])
    run = subprocess.run(cmd, capture_output=True, text=True)
    seg_file = os.path.join(out, 'case.nii.gz')
    if run.returncode != 0 or not os.path.exists(seg_file): raise RuntimeError('nnU-Net failed: ' + (run.stderr or run.stdout)[-400:])
    seg = sitk.ReadImage(seg_file); arr = sitk.GetArrayFromImage(seg); sx, sy, sz = seg.GetSpacing(); made = []
    for label, name in LABELS.items():
        mask = (arr == label)
        if mask.sum() < 50: continue
        verts, faces, _, _ = measure.marching_cubes(mask.astype(np.uint8), level=0.5, spacing=(sz, sy, sx))
        path = os.path.join(out, f'{name}.stl'); write_stl(path, verts[:, ::-1].tolist(), faces.tolist()); made.append({'name': f'{name}.stl', 'path': path, 'label': name})
    if not made: raise RuntimeError('The model found no structure in this scan')
    return made

class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body):
        data = json.dumps(body).encode(); self.send_response(code); self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_GET(self):
        self._send(200, {'ok': True, 'engine': 'dentalsegmentator', 'gpu': gpu(), 'nnunet': shutil.which('nnUNetv2_predict') is not None}) if self.path == '/health' else self._send(404, {'error': 'not found'})
    def do_POST(self):
        if self.path != '/segment': return self._send(404, {'error': 'not found'})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get('content-length', '0'))) or b'{}'); files = [p for p in body.get('files', []) if isinstance(p, str) and os.path.isfile(p)]
            if len(files) < 8: return self._send(400, {'error': 'Send the paths of at least 8 DICOM slices'})
            self._send(200, {'files': segment(files, body.get('engine', 'dentalsegmentator')), 'gpu': gpu()})
        except Exception as e:
            self._send(500, {'error': str(e)[:500]})
    def log_message(self, *a): pass

if __name__ == '__main__':
    if shutil.which('nnUNetv2_predict') is None: sys.exit('nnU-Net is not installed (pip install nnunetv2). See the install steps at the top of this file.')
    print(f'Dental Hub segmentation service on http://127.0.0.1:{PORT} (graphics card: {"yes" if gpu() else "no, this will be slow"})'); HTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
