# AI models: licences, limits and how they plug in

Date: 5 December 2026. Written for the owner, in plain language. We are not lawyers. Where a licence fact was not read by us on its own page, the line says "Pending source".

## 1. The decision

The owner decided on 5 December 2026: Dental Hub is for use inside his own clinics only. It is not sold, not handed to another clinic or company, and not distributed. Models are therefore chosen by accuracy, and research licences are accepted.

What the two kinds of licence mean for that decision:

| Licence kind | Plain meaning | Fits internal use? | What would change the answer |
|---|---|---|---|
| AGPL 3.0 (Ultralytics YOLO code and every model trained with it) | You may use and change it freely. If you give the software to someone else, or let people outside your organisation use it over a network, you must give them the complete source code of the whole program under the same licence | Yes, as long as only the owner's own staff use it | Selling the product, giving a copy to another clinic, or letting outside users (for example patients through a portal) use the model. Then either publish the whole product under AGPL, or buy an Ultralytics Enterprise licence, or remove the model |
| Non commercial data or weights (CC BY-NC, DENTEX, OralXrays-9 access terms) | Use is allowed for research and other non commercial purposes. Earning money with it is not allowed | Unclear, and this is the weak point: a private clinic that treats paying patients is a commercial setting. Using such a model as a silent helper for the dentist is a grey area, not a clear yes. A lawyer should confirm | Any use where the model's output is part of what the patient pays for, any sale, any redistribution |

Three rules follow, and the product enforces the first two:

1. No model weights are stored in the repository or in any zip. The repository is public, the weights are not ours to publish. They are downloaded on the clinic's own server by `node scripts/fetch-models.mjs`.
2. The patient portal and the public links never run a model. Only signed in staff with the permission "Run AI analysis" can.
3. Do not move the installed models to another clinic or company, and do not publish them. Each organisation must download them itself and accept the licences itself.

The public repository contains our own code. Because the server loads AGPL weights at run time only when the owner installs them, the repository itself carries no AGPL part. Pending source: whether running AGPL weights from our own program inside one organisation creates any duty at all (the usual reading is that it does not, because nothing is conveyed to anyone).

## 2. Every model that was considered

Columns as the owner asked. "Needs GPU" means a CUDA graphics card.

| Name | Source | Licence | Training data | Needs GPU | Status | Role in the app |
|---|---|---|---|---|---|---|
| YOLO26 Dental Detection (EuricoGVP) | https://huggingface.co/EuricoGVP/YOLO26_Dental_Detection, file `best.pt`, 44.1 MB | AGPL 3.0 or later for code and weights, read on the model card | OralXrays-9 (Chen et al., CVPR 2025), 12,688 panoramic pictures. The card states no dataset licence and says access is granted by the dataset authors. Non commercial as stated by the owner, Pending source | No | Installed by the fetch script. Converted to ONNX on the build machine on 5 December 2026 and run inside the app; proofs in `docs/screenshots/ai/app-proof-numbering-en.png` and `app-proof-bone-auto-en.png` | First choice detector on panoramic pictures: caries, lesions around roots (apical periodontitis), fillings, root canal fillings, implants, porcelain crowns, ceramic bridges, wisdom teeth, missing teeth. Default threshold 0.35 |
| DentalXrayAI (SubGlitch1) | https://github.com/SubGlitch1/DentalXrayAI, commit 5b8b126, file `best.pt`, 44,041,881 bytes | Repository Apache 2.0. Trained with Ultralytics, so AGPL 3.0 applies as Ultralytics states | Roboflow "dental-iyn0e" version 1, CC BY 4.0 as stated by the model author, Pending source | No | Installed by the fetch script. Installed and run on the build machine | Second detector on panoramic pictures: fillings, crowns and bridges, root canal fillings, impacted teeth, root remnants, caries (weak). Default threshold 0.25 |
| DentalSegmentator | Code https://github.com/gaudot/SlicerDentalSegmentator, weights on Zenodo record 10829675 | Code Apache 2.0, weights CC BY 4.0, as reported by a third party page and by the owner, Pending source (Zenodo cannot be reached from the build machine) | CBCT scans collected by its authors | No to run: it runs inside the server on the processor, through the ONNX engine of section 6. Time per scan on a processor: not measured, Pending source; expect many minutes | Optional. Installed with `node scripts/fetch-models.mjs --only dentalsegmentator`. The export step and the engine inside the server are written; the engine is tested with a stand in network; the real weights have not been run yet. Research-grade, not a medical device | CBCT: upper jaw and skull, lower jaw, upper teeth, lower teeth, lower jaw nerve canal, as coloured overlays on the slices and STL surfaces in the patient file |
| CBCT density rules (own code) | Own code: `server/src/core/segrules.ts`, `mcubes.ts`, `volread.ts`. The two marching cubes lookup tables are the classic public ones, copied from three.js | Own code. Tables: MIT (three.js) | None. No training | No | Built in and tested (6 automated checks in `seg.test.ts` and a browser run in English and Arabic). The automatic levels were tried on shapes made here and on the geometric phantom only, never on a patient scan | CBCT: bone, and the densest material (teeth, fillings, metal), split into upper and lower only when a clear gap exists. Teeth are not separated one by one and the nerve canal is not found |
| OralSeg | Pending source | CC BY-NC 4.0, as stated by the owner, Pending source | Pending source | Yes | Documented add on. A manifest entry exists, switched off. No wrapper was written for it | CBCT segmentation, same hook as DentalSegmentator |
| GEPAR3D | Hugging Face, behind an access request | CC BY-NC 4.0, as stated by the owner, Pending source | Pending source | Yes | Gated. The weights need a Hugging Face account and the approval of the model owner. We cannot request access for the owner | 3D tooth and root segmentation on CBCT. Would enter through the same hook |
| ToothXpert | Pending source | Weights Apache 2.0, about 15 GB, as stated by the owner, Pending source | Pending source | Yes | GPU only. Ready to install on a machine with a CUDA graphics card, not on a normal clinic computer | Large dental model. Not wired in. Would need its own service entry |
| PXseg | Paper in BMC Oral Health | Paper under CC BY-NC-ND 4.0. No public code and no public weights, only a service website, as stated by the owner, Pending source | Pending source | Unknown | Not available. If the weights are published later it enters through the plug in path | Tooth segmentation and numbering on panoramic pictures (reported DSC 0.882, F1 0.902, numbering F1 0.943) |
| thejasvini-292004/dental-cavity-detection | GitHub, `unet_cavity_final.onnx`, 7.8 MB in the repository | MIT | "Public dataset" exported from Roboflow, not named, licence not stated | No | Not available for use: weak by its own README (Dice about 0.21 to 0.25, recall 0.16) and it works on 128 pixel patches, not whole pictures | Caries mask. Not used |
| PriyankaYadav23/Caries-Detection | GitHub, `best.pt` 6.2 MB and `caries_model.pth` 9.2 MB | MIT repository, AGPL part (YOLOv8) | DENTEX | No | Not available for use: smaller and older than the two detectors above | Not used |
| surendra902/viscan-opg | GitHub code, weights 173 MB on Hugging Face | Code BSD 3, weights CC BY-NC-SA as stated by its author | DENTEX | No | Not available on the build machine (Hugging Face). Could be added by a manifest entry after conversion to ONNX | Faster R-CNN with DENTEX classes and tooth numbers. Not used |
| HyunchanAn/Dental_008 | Hugging Face | MIT repository, AGPL part (YOLOv8 segmentation) | DENTEX | No | Not available on the build machine (Hugging Face) | Tooth instances with numbers. Not used |
| tshzg/ToothmapNet | GitHub release asset | PolyForm Noncommercial | Pending source | No | Not available on the build machine (release assets cannot be reached) | Tooth numbering on panoramic pictures. Not used |
| DENTEX based detectors on Hugging Face (YOLO11 nano for caries, lesions and impacted teeth; OralGuard) | Hugging Face | AGPL (Ultralytics) | DENTEX: the paper says CC BY, the dataset card says CC BY-NC-SA 4.0 | No | Not available on the build machine. Weaker than the first choice by their own cards | Not used |
| zhiqin1998/DentYOLOX | GitHub | Apache 2.0 | None: code only, no trained dental weights | No | Not available: nothing to run | Not used |
| SerdarHelli U-Net tooth segmentation | GitHub, weights elsewhere | GPL 3.0 by its licence file | Abdi panoramic set, CC BY-NC | No | Not available on the build machine | Tooth mask on panoramic pictures. Not used |
| Whisper small, base and tiny (OpenAI), 8 bit ONNX exports | Hugging Face `Xenova/whisper-small`, `-base`, `-tiny`. The same files also sit on the npm registry in the third party packages `sts-whisper-small`, `-base`, `-tiny` | MIT for code and weights (LICENSE of https://github.com/openai/whisper). The licence stated on the export's own page: Pending source | About 680,000 hours of speech collected from the web, as OpenAI states. General speech, not dental | No | Optional download: `node scripts/fetch-models.mjs --only speech`. All three sizes were run on the build workspace of this step (5 December 2026, 2 processor cores) with the npm copies, on one public domain English recording. Arabic has not been tried: no Arabic recording with a usable licence could be reached there | Dictation: speech to text on the server (section 8) |
| Bone loss models (ramrajasekaran, Banksylel) | GitHub | MIT, or not read | Not stated | No | Not available: no weights in the repositories | Not used |
| face-api: tiny face detector with 68 point face landmarks | npm package `@vladmandic/face-api` 1.7.15, https://github.com/vladmandic/face-api. Weight files inside the package: `tiny_face_detector_model.bin` 193,321 bytes and `face_landmark_68_model.bin` 356,840 bytes. They come from https://github.com/justadudewhohacks/face-api.js | MIT for code and weight files, read in the LICENSE file of the npm package (Vladimir Mandic) and of the original project (Vincent Mühler). TensorFlow.js 4.22.0 is inside the package: Apache 2.0 | As the original README states: the detector on a custom set of about 14 thousand pictures with face boxes, the landmark network on about 35 thousand face pictures with 68 points each. The datasets are not named and no dataset licence is given, Pending source | No | Installed by `npm install`, no separate download. Run on the build machine: 1.4 to 2.2 seconds per photo on 2 processor cores | Smile design tool, button "Find the face landmarks": places the pupils and mouth corners and draws the midline points and the lip lines. A suggestion; the dentist checks and drags every point. General face model, not a medical device |
| Dense material detector | Our own code, `web/src/ai.ts` | Own code | None, rules only | No | Always there | Marks very dense material on any radiograph. Fallback when no model is installed |
| Measurements by the dentist | Our own code | Own code | None | No | Always there | Bone level from three clicks, angle, ruler, Steiner cephalometric angles, implant safety distances |

Bone loss detection, tooth numbering and the nerve canal on 2D pictures: no downloadable model was found for these. The dentist measures bone level by hand in the viewer.

### Runs on a clinic computer without a graphics card

1. YOLO26 Dental Detection (EuricoGVP), after the fetch script. Not timed by us. Its picture is four times larger than the next model's, so expect a few seconds per picture.
2. DentalXrayAI (SubGlitch1). Timed on the build machine, 2 processor cores: 0.6 to 0.85 seconds per panoramic picture.
3. The dense material detector and all measurements by the dentist: instant, in the browser.
4. Face landmarks for smile design (face-api). Timed on the build machine, 2 processor cores: 1.4 to 2.2 seconds per photo, in plain JavaScript on a helper thread, so the rest of the server keeps answering.
5. CBCT segmentation by density rules. Timed on the build workspace of this step, 2 processor cores shared with other work, on a helper thread: the phantom (128 x 128 x 64 voxels) 1.0 second and about 90 MB of memory; a test scan of 400 x 400 x 300 voxels made by enlarging the phantom 8.9 seconds and about 0.6 GB. A real scan has more bone and more noise, so expect somewhat more.
6. DentalSegmentator through the ONNX engine: it runs on the processor, but its time per scan is not measured (Pending source). The engine refuses a scan that would need more than 6 GB of memory and says so.
7. Speech to text for dictation (Whisper, 8 bit). Timed on the build workspace of this step, 2 processor cores shared with other work, on a helper thread, on one minute of clear English speech: small 22 to 25 seconds and about 1.1 GB of memory, base about 9.5 seconds and 0.5 GB, tiny about 6 seconds and 0.4 GB. A piece shorter than 30 seconds costs almost as much as a full one (about 5 seconds with small), because the network always reads a 30 second window.

### Needs a graphics card

1. DentalSegmentator: not required since it runs on the processor (see above), but without one expect long waits per scan.
2. OralSeg.
3. GEPAR3D, and it is also gated by an access request.
4. ToothXpert, about 15 GB.

Anything in the second list is optional. When it is not installed the app answers "This optional engine is not installed" and the page keeps working.

## 3. How a model plugs in, with no code change

All trained models run inside the Dental Hub server itself, on the processor, with `onnxruntime-node` (MIT licence, installed by `npm install`). Nothing runs as a separate program for the detectors, and no picture leaves the clinic.

1. The file `server/models/manifest.json` has one entry per engine: key, name, file name, input size, classes in the model's own order with the label shown on screen, the confidence threshold, the picture types it was built for, what it covers and does not cover, licence, source, the accuracy note shown to the dentist, and `research_only`.
2. The weight file sits beside it in `server/models/`. That folder ignores `.onnx` and `.pt` files in git, so weights cannot be committed by accident.
3. The server lists every entry and marks it installed when its file is there. The X-ray screen shows installed engines, shows the others as "not installed", and falls back to the rule engine.
4. The viewer sends the picture it is showing to `POST /api/files/:id/analyse?engine=<key>`. The server fits it to the model, runs it, keeps boxes above the threshold, removes duplicate boxes, and stores the rest as suggestions.
5. To add another ONNX detection model: put the file in `server/models/`, add one entry to the manifest, restart the server. Two answer shapes are understood automatically: rows of six numbers (box, confidence, class), or the raw YOLO shape (box, then one score per class).

To install the two detectors on a clinic server:

```
node scripts/fetch-models.mjs --install-tools
```

The script downloads each `best.pt` from its source, checks the size (and the checksum for the GitHub file), saves the licence texts beside it, converts it once to ONNX, reads the class order from the weights themselves and corrects the manifest if it differs, and prints what was installed and what was not. The conversion needs Python 3.10 or newer once, with the packages `ultralytics` and `onnx` (about 1 GB). After that Python is not needed to run the app. Flags: `--only eurico` or `--only subglitch`, `--skip-convert`, `--from <file>` to use a `best.pt` downloaded by hand.

Safety: a `.pt` file is a Python pickle, which means opening it runs code that is inside it. Take these files only from the two sources named in the table, let the script check them, and never open a `.pt` that reached you by other means.

Tested on the build machine on 5 December 2026: the Hugging Face download failed politely (the network there is closed to Hugging Face); the GitHub download, the checksum, the conversion and the class order check all passed for the SubGlitch model.

## 4. The warning of the first choice model's own author

The model card of YOLO26 Dental Detection is headed "Research and education only". In substance it says: this is not a medical device; it has no clinical validation and no regulatory approval; it should not be used for diagnosis, screening, triage or any decision about a patient; caries and apical periodontitis are its weakest classes; there was one training run, no outside validation and no bias analysis; it was tested only at 1280 pixels; commercial or closed source use needs an Ultralytics Enterprise licence.

Its published numbers on its own test split of 2,000 pictures: all classes precision 0.874, recall 0.881, mAP50 0.919. Decay 0.810, 0.762, 0.848. Apical periodontitis 0.722, 0.676, 0.747. Mean F1 peaks at 0.88 at confidence 0.348. These numbers were not measured by us and not on Egyptian patients.

What the screen does about it:

1. The panel is headed "Assistive detection. Not a diagnosis." and says a dentist must review every finding.
2. For a research model a red line says: "Research model, not a medical device. Its author says it must not decide anything about a patient. You decide from the picture."
3. Every box is a suggestion. Nothing enters the patient file or the tooth chart until a user marked as a dentist accepts it. Reception and IT cannot accept.
4. Confidence is shown in words: low under 50%, medium to 75%, high above. Low confidence boxes are dashed and say they are more likely wrong than right.
5. Classes the model is weak on carry a note on each box.
6. Every run, every accept, correction and rejection is written to the audit log with who and when.
7. The Analytics numbers show how often dentists accepted or rejected each engine, which is the clinic's own measure of whether the model helps.

The owner's decision to use a research model on real patients' pictures goes beyond what its author intends. The app keeps the dentist as the only one who decides, and that should stay so. Pending source: whether the Egyptian Drug Authority requires registration for software that marks findings on radiographs.

## 5. The panoramic pipeline as it stands

1. A panoramic picture is uploaded to the patient file (JPEG, PNG or DICOM) and linked to today's visit.
2. The dentist opens it and presses "Analyse this picture". The server runs the installed detector and stores its suggestions. Without an installed model the rule engine marks dense material instead.
3. The dentist adds what no model finds: a box drawn by hand with a label, a bone level measured with three clicks (enamel edge, bone crest, root tip, giving a share of the root length and a stage range), an angle, a length with the calibrated ruler.
4. Each suggestion is accepted, corrected or rejected. An accepted finding can be sent to the tooth chart with a tooth number, during an open visit.
5. Confirmed findings appear in the patient timeline and feed the oral health score, a plain sum with its reasons listed.
6. Reviewed findings can be exported as a training set (boxes and labels, no patient names): the clinic's own data for a model of its own later.

Missing from the pipeline today: automatic tooth numbering by a model (the dentist's three mark numbering guide gives estimated numbers by geometry), bone loss detection, segmentation of teeth or the nerve canal on 2D pictures, and any measurement of the model's accuracy on the clinic's own patients.

For CBCT: the slice viewer shows the scan. Segmentation by density rules is built in, and a trained model is the optional add on; both are in section 6.

## 6. CBCT segmentation: density rules built in, DentalSegmentator as the optional trained model

Everything runs inside the Dental Hub server, on the processor, on a helper thread, one scan at a time. No other program is opened and nothing leaves the server. The dentist starts it from the CBCT slice viewer (button "Segmentation"), the screen shows queued, running with a percent, done or failed, and the state is kept in the database so it is still there after a reload.

### 6.1 Density rules (built in, own code)

1. The server reads the DICOM slices of the study (uncompressed only), in the order of their place in space. A scan of more than about 50 million voxels is averaged down (2 or 3 voxels become one in each direction) while it is read.
2. Three brightness levels are chosen from the histogram (Otsu's method for four groups: air, soft tissue, bone, densest material). The dentist can set the bone level and the dense level by hand and run again.
3. Dense material: connected bodies above the dense level; bodies under 4 cubic mm are dropped as specks. Bone: connected bodies at or above the bone level, without the one voxel shell around dense bodies; bodies under 100 cubic mm or under 1% of the largest are dropped.
4. Upper and lower: dense voxels are counted per slice; only when a clear gap exists between two humps is the dense material split, body by body. With teeth in contact, or one jaw only, it is not split and the result says so.
5. One closed surface per structure is built with marching cubes and smoothed without shrinking (Taubin's method), at most 400,000 triangles each, written as binary STL in mm.
6. It is stored as a new study titled "Segmentation (density rules)" in the patient's file: one STL per structure and a packed label map. The slice viewer paints the structures over the three views (each can be switched off, with a see through slider) and opens the surfaces in the 3D viewer, one colour per structure.

Said on the screen and stored with the result: "Separated by density rules, not by a trained model. Teeth are not separated one by one, and the nerve canal is not found. Metal causes streaks that are picked up as dense material. Not a diagnosis."

Limits, plainly: CBCT brightness is not calibrated like medical CT, so the automatic levels can be wrong on a real machine; they were tried only on shapes made here and on the geometric phantom. Dentin and dense bone overlap in brightness on real scans, so "dense material" will mostly be enamel, fillings and metal, and roots may fall into "bone". Volumes are voxel counts times the voxel size the files give.

### 6.2 DentalSegmentator (optional, trained, research-grade, not a medical device)

What is written: (a) an engine inside the server (`server/src/core/seg3d.ts`) that runs a 3D network exported to ONNX with onnxruntime-node: resizing to the model's voxel size, scaling of the values, overlapping windows with half steps and bell shaped blending as nnU-Net does, the most likely label per voxel, and the label map brought back to the grid of the scan; (b) an install step in `scripts/fetch-models.mjs` that reads the file list and checksum from the Zenodo record, downloads the zip, and uses Python once (PyTorch and nnU-Net) to write `server/models/dentalsegmentator.onnx` and the settings file `dentalsegmentator.json` (window size, voxel size, scaling values and label names, taken from the model's own plans).

What is tested: the engine, with a tiny stand in network written by the tests themselves (one step, with an answer known in advance): window places against nnU-Net's published rule, blended scores equal to the formula at every voxel, labels after a change of voxel size and padding, and a whole job from DICOM files to surfaces. The stand in is not a model and is never offered to users.

What is NOT done: the real DentalSegmentator weights have not been run yet, and the export step has not been run, because Zenodo is closed where this step was built. So the first results on a real scan must be checked against the slices by a dentist before any use. Known differences from nnU-Net's own inference: resizing is linear (nnU-Net uses a cubic spline), mirroring at test time is off, one fold is used. Whether the direction of the slices matches what the model was trained on is not verified.

To install, on the clinic server:

1. Read the licence on the Zenodo record 10829675.
2. `node scripts/fetch-models.mjs --only dentalsegmentator --install-tools` (needs Python 3.10 or newer once; it downloads PyTorch and nnU-Net, about 2 GB, and the model zip). If the download is blocked: download the zip by hand and add `--from <the zip>`.
3. Restart Dental Hub. In the CBCT viewer, "Segmentation" then offers the trained model beside the density rules, with the line "research-grade, not a medical device".
4. Try it on the CBCT test phantom first, then on one scan whose anatomy you know.

Until then the screen offers the density rules only and says how to install the trained model, and `POST /api/studies/:id/segmentation` with that method answers 501 "This trained model is not installed on this server". Covered by an automated test.

### 6.3 The older hook

`POST /api/studies/:id/segment?engine=dentalsegmentator` with `scripts/segment_service.py` (a separate Python service) is still in the code, switched off, and was never tested. The path of 6.2 replaces it, because it keeps the model inside the server.

## 7. Pending source

1. Dataset licence of OralXrays-9 (the model card states none).
2. Dataset licence page of Roboflow "dental-iyn0e" used by the SubGlitch model.
3. Licences of DentalSegmentator weights, OralSeg, GEPAR3D, ToothXpert and PXseg, read on their own pages. They are recorded here as stated by the owner or by third party pages.
4. The nnU-Net dataset number and label numbers of DentalSegmentator used in `scripts/segment_service.py` (written from memory of its instructions). The newer install step reads the label names from the model's own files instead.
5. Whether internal use of AGPL weights creates any duty, and whether non commercial licences allow use in a private clinic. Ask a lawyer.
6. Whether the Egyptian Drug Authority requires registration for this kind of software.
7. The checksum of the Hugging Face `best.pt`: the fetch script prints it at the first download. Write it down and compare it on later downloads.
8. Speed and accuracy of the first choice model on a clinic computer and on the clinic's own pictures: not measured by us.
9. Names and licences of the picture sets used to train the two face-api weight files. The original README gives only their sizes. The weight files themselves are MIT.
10. DentalSegmentator inside the server: that the export step works on the published zip, the time and memory per scan on a clinic processor, and whether the slice direction matches the model's training data. None of these could be checked without the weights.
11. The automatic levels of the CBCT density rules on real scans from the clinic's own machine: not measured.
10. Accuracy of the face landmarks on real patient photos (retractors, open mouth, glasses, tilted heads): not measured. Checked on one public domain portrait only.
12. Whisper for dictation: the licence text on the Hugging Face pages of the ONNX exports (Xenova/whisper-*), whether the files there are byte for byte the npm copies that were run, and the quality on Egyptian Arabic and on dental words. None of these could be checked from the build workspace.

## 8. Speech to text for dictation (Whisper, optional download)

"Dictate a note" records the microphone in the browser and sends the sound to the Dental Hub server only. The server turns it into text with a Whisper network (OpenAI, MIT licence) in ONNX form, run by onnxruntime-node on the processor, on a helper thread. The sound is held in memory for the length of the request, is never written to disk, and never leaves the server. The code that prepares the sound and writes the text token by token is our own (`server/src/core/whisper.ts`); no new package was added.

| | |
|---|---|
| Install | `node scripts/fetch-models.mjs --only speech` (default size small, about 250 MB). Other sizes: `--speech base` (80 MB) or `--speech tiny` (45 MB). If Hugging Face cannot be reached: add `--speech-source npm`. No Python is needed. Files go to `server/models/speech/<key>/`, which git ignores |
| Check after install | `npm run build`, then `node scripts/speech-proof.mjs` (prints the text of the public domain test recording and the time), and `npm test` (the last speech test then runs on the real model) |
| Recommended size | small. Reason: tiny and base make clear mistakes even in English, and Whisper's Arabic gets worse quickly as the model gets smaller. small needs about 1.1 GB of memory and wrote one minute of speech in 22 to 25 seconds on 2 shared cores. Whether small is good enough for Egyptian Arabic mixed with English dental words: Pending source, it has not been tried. If it is not, the next step is Whisper medium (about three times slower), which the install command does not offer yet |
| Another model | A larger Whisper, or one tuned for Arabic, in the same file layout (the two ONNX files with `config.json`, `generation_config.json`, `vocab.json`, `added_tokens.json`, `merges.txt`) can be used without a code change: put the folder on the server and start the server with `DH_SPEECH_DIR=<folder>`. `DH_SPEECH_MODEL=off` switches speech to text off. Not tried with any model other than the three sizes above |
| Languages | English, Arabic, or "English or Arabic (the model chooses)". The choice is made on the first piece that holds speech |
| Hint words | A short list of note headings and dental words is given to the network as a hint, in the language spoken (`hints` in `server/models/manifest.json`). It nudges spelling; it does not make the network a dental model |
| Guards | Silence is not sent to the network (these networks invent words on silence). A text that goes round in circles is cut. A recording is at most 5 minutes; the screen sends pieces of at most 28 seconds, cut at pauses |
| Without a model | The screen says so and shows the install command; typing and pasting still work. The browser's own speech recognition is offered only as a fallback, with the warning that the browser sends the sound to its maker, and IT can switch that fallback off (Settings, Clinic profile) |
| Not a medical device | Whisper is a general speech model. It mishears names, numbers, tooth numbers and dental words. The text is a draft that the dentist reads and corrects before the note is saved |

What was run where, exactly: on the build workspace of this step (2 processor cores), with the 8 bit ONNX files taken from the npm copies (`sts-whisper-tiny`, `-base`, `-small`, published by a third party; their checksums are recorded in the manifest so the install command can say whether the files from Hugging Face are the same). Recording: 11 seconds of President Kennedy's 1961 inaugural address (public domain). Results: small wrote all 22 words right; base wrote all 22 words right; tiny wrote "you are country" for "your country". Through the web app in a test browser with a pretend microphone playing that recording, small wrote the sentence right in two pieces, in English and Arabic screens. Not run: any Arabic speech, any dental dictation, any real microphone in a real room, and the download from Hugging Face itself (it cannot be reached from that workspace; the npm route was run).

- Run by the owner on his own machine on 5 December 2026 (file `docs/screenshots/ai/proof-oralxrays9-yolo26m-pano-05.png` with its JSON, made with `scripts/ai-proof.py`): model `oralxrays9-yolo26m` (EuricoGVP/YOLO26_Dental_Detection, 1280 px, threshold 0.35) on the sample panoramic pano-05.jpg gave 9 suggestions in 2,305 ms on the processor: Filling 5, Missing tooth 2, Porcelain crown 2, confidence 0.69 to 0.91, none low. The same model is now installed on the build machine and has been run inside the app: `docs/screenshots/ai/app-proof-numbering-en.png` and `app-proof-bone-auto-en.png`.
- Tooth numbering guide (built 5 December 2026): on a panoramic picture the dentist marks three points on the tooth row (right end, midline, left end) and chooses the last tooth of each quadrant; every suggestion on that picture then carries an estimated FDI tooth number from average tooth widths, shown as an estimate until the dentist confirms it. It is geometry, not detection: it can be off by one tooth with crowding, spaces or drifted teeth. Automatic numbering by a model is not installed: ToothmapNet (PolyForm Noncommercial) is only a GitHub release asset that the build machine cannot fetch, and PXseg has no public weights. Bone loss detection by a trained model is not installed: no downloadable bone loss model was found. Two measuring tools exist instead: three clicks by the dentist, and the automatic bone level on a line described below.
- Teeth masks for the Abdi panoramic set exist in git in SerdarHelli/Segmentation-of-Teeth-in-Panoramic-X-ray-Image-Using-U-Net (`Custom_Masks/splitted_masks.zip`, `Original_Masks/Orig_Masks.zip`), licence GPL 3, pictures non commercial and not in that repository. For internal use this could be the start of a tooth numbering model, after downloading the pictures from Mendeley and training. Nothing was done with it.
- Automatic bone level (built 5 December 2026, rule based, runs on the server): the dentist draws one line in the gap between two teeth, from the enamel edge level to the root tip level; the browser sends the grey values along that line to `POST /api/ai/bone-level`; the server finds where the profile climbs from dark to bright and stays bright, and answers the share of the root length, the stage range and a confidence that is capped at 75%. The point is shown on the picture and nothing is saved until the dentist saves it. When the edge is not clear the answer is "mark it by hand". It is not a trained model and its accuracy was not measured against a dentist's reading; a badly placed line gives a wrong answer. Tested with constructed profiles (healthy, moderate, severe, flat, a bright speck) in `ai.test.ts`, and run in the browser on the sample panoramic by `scripts/screenshots4.py`.
- Face and smile landmarks for the smile design tool (built 5 December 2026, runs on the server, `POST /api/ai/face-landmarks`, permission `designs.view`): the browser scales the photo to at most 640 pixels on the long side and sends it as plain RGB bytes; the answer holds both pupil centres, both mouth corners, four midline points (between the eyes, nose tip, upper lip centre, chin), the lower edge of the upper lip and the upper edge of the lower lip as five points each, a confidence, the time taken and the model's name, version and licence. All points are fractions of the picture; "left" and "right" mean the sides of the picture. The photo is read in memory and not stored. Model: `@vladmandic/face-api` 1.7.15 (MIT), tiny face detector plus 68 point landmarks, 0.55 MB of weights inside the npm package. What was chosen and why: the package's self contained build is loaded with its own plain JavaScript maths, so nothing is downloaded beyond npm and no native add on is needed. Rejected: the `tfjs-node` route (its native part is downloaded from Google storage, which the build machine cannot reach), the `@tensorflow/tfjs` plus wasm route (installed from npm to measure it, not run: it adds about 300 MB of packages), the larger SSD MobileNet detector in the same package (5.6 MB, slower, not needed for one front photo), and ONNX landmark files from GitHub (not needed once this worked; no licence check was done on them). Test picture: the NASA portrait `server/sample-media/photos/portrait-astronaut.jpg` (public domain); pupils and mouth corners came out within about 3 pixels (of 512) of the places read by eye. No face in the picture gives `found: false` with a plain sentence. If the package is missing, or `DH_FACE_MODEL=off` is set, the answer is 503 with one sentence and the smile tool works by hand. Not a dental model and not a medical device; limits are in section 7, items 9 and 10.
