# Smile design: how accurate the automatic face points are

The smile design tool can place the face points for you (pupils, mouth corners, midline points, lip lines) with a small face model that runs on the clinic server: face-api 1.7.15, tiny face detector with 68 face points, MIT licence. This page says how close those points are to points marked by hand, on which kinds of photos the model is good enough, where it is weak, what the screen now does about it, and what could replace it.

Measured on 5 December 2026 in this repository, on the processor only, with `scripts/face-eval.mjs`. The numbers below are what the app does now, with the straightened retry described next; the numbers from before that change are kept in the before and now table.

**Straightened retry (in the app since 5 December 2026).** The server runs the model on the photo. When the line between the pupils is tilted more than 15 degrees, it turns the photo by that angle so the pupils are level, runs the model again and moves the points back onto the photo as it is. When no face is found, it tries the photo turned 15, minus 15, 30 and minus 30 degrees, in that order, and straightens again if the head is still tilted more than 15 degrees on the copy that worked. The screen then says that a straightened retry was used and by how many degrees the photo was turned. Code only (`server/src/core/facemodel.ts`), no new package. Cost: one more run of the model (about 2 seconds) on a tilted photo, up to five more when no face is found.

## Short answer

* On ordinary front photos (smile, small face in the frame, head tilted up to about 9 degrees) the model is **good enough to place the points, which the dentist then checks**. With glasses it is good enough on average; one photo that the model missed before is now found through the retry, with a mouth corner 11.3% off, which makes the glasses group weak by the strict rule (see the verdicts). The pupils land about 3% of the pupil distance from the hand marks on average (about 2 mm on an adult face), the mouth corners about 4.5% (about 3 mm).
* With the head tilted 30 degrees (photo turned in its own plane) the straightened retry now finds the face on 25 of 25 photos (before: 19) with the pupils 3.1% and the mouth corners 4.4% off on average (before: 6.2% and 8.9%). It stays weak by the rule only because one photo had a mouth corner at 10.8%. At 20 degrees one photo of 25 still has the whole face put in the wrong place (eyes 51%, mouth corners 93% off): the first run lands on the wrong spot, so the retry cannot help. With the eyes hidden the face is now found on 23 of 25 photos (before: 14), but the eyes are 6.9% off on average: weak.
* **Cheek retractor photos were not measured on real photographs.** No freely licensed retractor photo could be found from here. With a retractor drawn over the mouth of the 25 portraits the face was always found and most photos stayed close, but on one photo the whole face was placed wrongly (mouth corners off by 108% of the pupil distance), so even this mild imitation is weak. A drawing does not pull the lips and cheeks apart as a real retractor does, and the model was trained on ordinary faces, not on retracted mouths. Until real retractor photos are measured, treat it as not usable for retracted smiles and place the mouth corners and lip lines by hand. The screen now says so when the mouth is wide open.
* The chin point and the nose tip follow a slightly different definition in the model than a dentist would mark (see "Limits of this measurement"); use them as rough guides only.

## How it was measured

1. Each picture has a reference file beside it with the points marked by hand, in pixels of the picture. The points: both pupils, both mouth corners, between the eyes, nose tip, top of the upper lip, lowest point of the chin, and three points each of the upper and lower lip lines (the inner edges of the lips). Left and right are the sides of the picture.
2. **The reference points were marked by the build assistant (Claude) by hand,** on copies enlarged 3 to 10 times with a pixel grid drawn over them, not by a dentist and not by the model. The reading error is about 1 to 2 pixels. A first round of marks had a reading error of about 2 pixels downwards (the grid labels sat below their lines); it was found by comparing the marks with the grid positions and corrected before the numbers below were taken. The corrected marks are in `scripts/face-eval-refs.json`.
3. The script shrinks each picture the way the screen does (long side at most 640 pixels), runs the model, turns its points back into pixels of the original picture and compares them with the reference.
4. Errors are given as a share of the distance between the two reference pupils (normalised mean error, NME), so photos of different sizes can be compared. 5% is about 3 mm on an adult face (pupil distance about 60 to 65 mm). For each condition the table gives the mean and the worst picture. Angles are the difference between the model's and the reference's line between the pupils, and between the two midlines.
5. Verdict limits (an Assumption chosen for this tool, not a published standard): **good enough** when the face is found on at least 90% of the pictures, the eyes and mouth corners are within 5% on average and within 10% on every picture, and the pupil line is within 2 degrees on average; **weak** when the face is found on at least 70% and the eyes and mouth corners are within 10% on average; otherwise **not usable**. Only the eyes and mouth corners decide the verdict, because the smile guides are drawn from them.

### Repeat it

```
npm run build
node scripts/face-eval-fetch.mjs /tmp/face-eval          (downloads the 24 portraits from GitHub, copies the NASA portrait)
node scripts/face-eval.mjs /tmp/face-eval --synthetic    (about 15 to 45 minutes on one processor core; add --once to measure one run of the model per photo, as before the straightened retry)
```

The pictures are not kept in this repository. `face-eval.json` in the folder holds every number, including the model's points for each picture.

To measure on your own photos (for example real retractor photos of consenting patients): open a smile design, press **Mark reference points for accuracy**, mark the twelve points, choose the condition, press **Download the photo** and **Export the reference file (JSON)**, put both files in one folder and run `node scripts/face-eval.mjs <folder>`.

## Pictures used

| Condition | Pictures | Real or synthetic | Source | Licence |
|---|---|---|---|---|
| plain smile | 12 | real | 11 official portraits from [unitedstates/images](https://github.com/unitedstates/images) (US Congress, Government Publishing Office), plus the NASA astronaut portrait already in `server/sample-media/photos` | US government works, public domain (the unitedstates/images README says the GPO assured them all photos are public domain; the project's own files are CC0). NASA photo: public domain |
| glasses | 10 | real | unitedstates/images | as above |
| far (small face, pupil distance 46 to 73 px) | 3 | real | unitedstates/images | as above |
| head tilted 5 to 9 degrees (natural) | 4 of the above | real | unitedstates/images (F000450, L000602, P000621, T000487) | as above |
| synthetic: head tilted 10, 20, 30 degrees (the photo turned in its own plane); half size; dark (40% light); soft focus; mirror image; glasses frame drawn; eyes hidden by a dark bar; cheek retractor drawn | 25 each (one per real picture) | **synthetic**, made from the 25 real pictures by the script | same | same |

The exact files: `scripts/face-eval-refs.json` lists each picture with its download address, licence and the hand marks. Pictures were skipped when their licence was unclear; no picture of a patient was used.

## Results

Errors are mean / worst picture, as a share of the pupil distance. Angles in degrees, mean / worst. Time: about 2.2 to 2.6 seconds per photo on one core of this server (plain JavaScript maths); about 4.4 to 5.3 seconds on average for tilted photos, where the straightened retry runs the model again.

| Condition | Pictures | Face found | Eyes | Mouth corners | Midline | Lip lines | Pupil line (deg) | Midline (deg) | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| plain smile | 12 real | 100.0% | 3.2% / 4.6% | 4.5% / 8.8% | 6.1% / 11.9% | 4.6% / 5.9% | 0.6 / 1.3 | 2.3 / 7.2 | good enough (dentist checks) |
| far (small face) | 3 real | 100.0% | 3.3% / 4.5% | 4.6% / 7.7% | 13.7% / 18.2% | 4.3% / 5.9% | 0.4 / 0.9 | 1.9 / 3.0 | good enough (dentist checks) |
| glasses | 10 real | 100.0% | 3.0% / 3.7% | 5.1% / 11.3% | 7.9% / 18.4% | 5.3% / 10.0% | 0.6 / 1.8 | 2.6 / 4.8 | weak |

The same real pictures grouped by how much the head is tilted in the hand marks:

| Condition | Pictures | Face found | Eyes | Mouth corners | Midline | Lip lines | Pupil line (deg) | Midline (deg) | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| head level, under 5 degrees | 21 real | 100.0% | 3.1% / 4.5% | 4.8% / 11.3% | 8.1% / 18.4% | 4.8% / 10.0% | 0.5 / 1.4 | 2.0 / 6.0 | weak |
| head tilted 5 to 9 degrees (natural) | 4 real | 100.0% | 3.0% / 4.6% | 4.2% / 5.9% | 5.9% / 8.0% | 5.0% / 6.4% | 0.9 / 1.8 | 4.1 / 7.2 | good enough (dentist checks) |

Synthetic copies of the same 25 pictures (labelled synthetic; never reported as photographs):

| Condition | Pictures | Face found | Eyes | Mouth corners | Midline | Lip lines | Pupil line (deg) | Midline (deg) | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| synthetic: head tilted 10 degrees (photo turned) | 25 synthetic | 100.0% | 3.3% / 5.1% | 4.7% / 12.3% | 7.8% / 18.8% | 4.6% / 10.0% | 0.6 / 1.7 | 2.5 / 6.9 | weak |
| synthetic: head tilted 20 degrees (photo turned) | 25 synthetic | 100.0% | 5.0% / 51.1% | 8.3% / 93.4% | 10.8% / 84.2% | 8.0% / 89.4% | 1.3 / 17.3 | 3.0 / 19.6 | weak |
| synthetic: head tilted 30 degrees (photo turned) | 25 synthetic | 100.0% | 3.1% / 5.1% | 4.4% / 10.8% | 8.0% / 18.7% | 4.5% / 9.4% | 0.6 / 2.4 | 2.3 / 7.0 | weak |
| synthetic: half size | 25 synthetic | 100.0% | 2.9% / 5.3% | 4.5% / 11.1% | 7.9% / 18.6% | 4.7% / 9.5% | 0.6 / 2.1 | 2.2 / 6.3 | weak |
| synthetic: dark (40% light) | 25 synthetic | 100.0% | 3.1% / 5.0% | 4.3% / 9.9% | 7.7% / 18.7% | 4.2% / 8.2% | 0.6 / 2.4 | 2.1 / 6.4 | good enough (dentist checks) |
| synthetic: soft focus | 25 synthetic | 100.0% | 3.5% / 19.1% | 5.0% / 15.8% | 8.5% / 20.2% | 5.2% / 17.1% | 0.6 / 1.9 | 2.3 / 6.3 | weak |
| synthetic: mirror image | 25 synthetic | 100.0% | 3.1% / 5.9% | 4.8% / 9.0% | 7.6% / 17.8% | 4.5% / 7.5% | 0.6 / 2.1 | 2.1 / 6.0 | good enough (dentist checks) |
| synthetic: glasses frame drawn | 25 synthetic | 100.0% | 2.7% / 4.1% | 4.7% / 9.7% | 7.5% / 17.4% | 4.5% / 8.5% | 0.8 / 3.4 | 2.1 / 6.6 | good enough (dentist checks) |
| synthetic: eyes hidden by a dark bar | 25 synthetic | 92.0% | 6.9% / 12.4% | 6.5% / 14.1% | 9.0% / 18.8% | 5.9% / 11.5% | 2.0 / 7.4 | 2.8 / 8.1 | weak |
| synthetic: cheek retractor drawn | 25 synthetic | 100.0% | 4.7% / 48.2% | 9.3% / 107.8% | 12.1% / 99.1% | 9.7% / 110.4% | 0.9 / 7.5 | 2.1 / 6.3 | weak |

Before the straightened retry (one run of the model per photo, `scripts/face-eval.mjs --once`) and now, same photos and same reference points (errors mean / worst):

| Condition | Face found before → now | Eyes before → now | Mouth corners before → now | Pupil line (deg) before → now | Verdict before → now | Straightened retries |
|---|---|---|---|---|---|---|
| plain smile (12 real) | 100.0% → 100.0% | 3.2% / 4.6% → 3.2% / 4.6% | 4.5% / 8.8% → 4.5% / 8.8% | 0.6 / 1.3 → 0.6 / 1.3 | good enough → good enough | 0 of 12 |
| far (small face) (3 real) | 100.0% → 100.0% | 3.3% / 4.5% → 3.3% / 4.5% | 4.6% / 7.7% → 4.6% / 7.7% | 0.4 / 0.9 → 0.4 / 0.9 | good enough → good enough | 0 of 3 |
| glasses (10 real) | 90.0% → 100.0% | 3.2% / 3.7% → 3.0% / 3.7% | 4.4% / 8.4% → 5.1% / 11.3% | 0.7 / 1.8 → 0.6 / 1.8 | good enough → weak | 1 of 10 |
| synthetic: head tilted 10 degrees (photo turned) (25 synthetic) | 100.0% → 100.0% | 3.3% / 5.1% → 3.3% / 5.1% | 4.7% / 12.3% → 4.7% / 12.3% | 0.6 / 1.7 → 0.6 / 1.7 | weak → weak | 0 of 25 |
| synthetic: head tilted 20 degrees (photo turned) (25 synthetic) | 100.0% → 100.0% | 5.3% / 51.1% → 5.0% / 51.1% | 8.6% / 93.4% → 8.3% / 93.4% | 1.5 / 17.3 → 1.3 / 17.3 | weak → weak | 22 of 25 |
| synthetic: head tilted 30 degrees (photo turned) (25 synthetic) | 76.0% → 100.0% | 6.2% / 31.0% → 3.1% / 5.1% | 8.9% / 36.7% → 4.4% / 10.8% | 1.5 / 5.6 → 0.6 / 2.4 | weak → weak | 25 of 25 |
| synthetic: half size (25 synthetic) | 100.0% → 100.0% | 2.9% / 5.3% → 2.9% / 5.3% | 4.5% / 11.1% → 4.5% / 11.1% | 0.6 / 2.1 → 0.6 / 2.1 | weak → weak | 0 of 25 |
| synthetic: dark (40% light) (25 synthetic) | 96.0% → 100.0% | 3.0% / 5.0% → 3.1% / 5.0% | 4.2% / 9.9% → 4.3% / 9.9% | 0.6 / 2.4 → 0.6 / 2.4 | good enough → good enough | 1 of 25 |
| synthetic: soft focus (25 synthetic) | 92.0% → 100.0% | 3.7% / 19.1% → 3.5% / 19.1% | 5.0% / 15.8% → 5.0% / 15.8% | 0.7 / 1.9 → 0.6 / 1.9 | weak → weak | 2 of 25 |
| synthetic: mirror image (25 synthetic) | 92.0% → 100.0% | 3.2% / 5.9% → 3.1% / 5.9% | 4.9% / 9.0% → 4.8% / 9.0% | 0.6 / 2.1 → 0.6 / 2.1 | good enough → good enough | 2 of 25 |
| synthetic: glasses frame drawn (25 synthetic) | 100.0% → 100.0% | 2.7% / 4.1% → 2.7% / 4.1% | 4.7% / 9.7% → 4.7% / 9.7% | 0.8 / 3.4 → 0.8 / 3.4 | good enough → good enough | 0 of 25 |
| synthetic: eyes hidden by a dark bar (25 synthetic) | 56.0% → 92.0% | 6.7% / 12.4% → 6.9% / 12.4% | 6.1% / 14.1% → 6.5% / 14.1% | 1.3 / 3.1 → 2.0 / 7.4 | not usable → weak | 9 of 25 |
| synthetic: cheek retractor drawn (25 synthetic) | 100.0% → 100.0% | 4.7% / 48.2% → 4.7% / 48.2% | 9.3% / 107.8% → 9.3% / 107.8% | 0.9 / 7.5 → 0.9 / 7.5 | weak → weak | 0 of 25 |

### Verdict per condition

* **Plain smile, real (12 photos): good enough to place points that the dentist then checks.** Eyes 3.2% on average (about 2 mm), mouth corners 4.5% (about 3 mm), worst mouth corner 8.8%. The retry was never needed.
* **Glasses, real (10 photos): weak by the rule, good enough on average.** Before, the model missed 1 photo of 10 (rimless glasses, beard); the retry on a copy turned 15 degrees now finds it, eyes 0.9% off, but its mouth corner is 11.3% off. That corner is 10% to 12% off on every copy of that photo, so the model and the hand mark disagree about where the corner is under the moustache; it may be the marker. The other 9 photos: eyes 3.2%, mouth corners 4.4%.
* **Far, small face (3 real photos, pupil distance 46 to 73 pixels): good enough** for eyes and mouth corners; the midline points are worse (13.7%) on small faces.
* **Head tilted 5 to 9 degrees, real (4 photos): good enough.** Under the 15 degree limit, so no retry.
* **Head tilted 10 degrees, synthetic: weak by the rule** only because one photo had a mouth corner at 12.3% (the same photo as above); the averages are the same as a straight photo. No retry (under 15 degrees).
* **Head tilted 20 degrees, synthetic: weak.** Retry used on 22 of 25. Averages a little better (eyes 5.0%, mouth corners 8.3%), but the one photo where the whole face lands in the wrong place is not fixed by the retry.
* **Head tilted 30 degrees, synthetic: weak by the rule, much better than before.** Found on 25 of 25 (before 19), eyes 3.1% and mouth corners 4.4% on average, worst 10.8%. Before, this was close to not usable.
* **Half size, dark, soft focus, mirror image, glasses frame drawn (synthetic): good enough on average;** the face is now found on all of them. Half size and soft focus stay weak by the rule because of single photos (one soft photo with 19% eye error).
* **Eyes hidden by a dark bar (synthetic, like dark sunglasses): weak** (before: not usable). Found on 23 of 25 (before 14), but eyes 6.9% off on average, worst 12.4%.
* **Cheek retractor drawn (synthetic): weak.** One photo placed wrongly; the retry is not triggered there. **Real retractor photos: not measured, treat as not usable** and place the points by hand.

## What the screen does now

On the smile design screen, after **Find the face landmarks**:

* **Straightened retry note** (grey box): when the server turned the photo and ran the model again, the screen says why (the head was tilted, or no face was found at first), by how many degrees the photo was turned, and that the points are shown on the photo as it is.

* **Warnings** (red box under the status line, English and Arabic) when the photo is of a kind where the model was measured as weak:
  * head tilt: the line between the pupils more than 15 degrees from level, when no straightened retry was used (after a retry the tilt has already been dealt with, so this warning is left out). Measured: 10 degrees is as good as a straight photo, 20 degrees gave the large failures. 15 is between the two;
  * low confidence: the model's own confidence under 0.6. All 4 photos where the model placed the whole face wrongly had a confidence of 0.41 to 0.56; 2 of the 24 good real photos were also under 0.6 (0.45 and 0.46), so the warning sometimes shows on a good result;
  * mouth wide open: the gap between the lip lines in the middle is more than 0.35 of the mouth width. On the 24 real smiles the model's gap was at most 0.31; a cheek retractor opens the mouth far more. This limit is an Assumption until real retractor photos are measured.
* **Hand tools**: a magnified view (4 times) of the photo round a point while it is dragged; the arrow keys move the last picked point by 1 pixel (with Shift by 10); **Reset to the model points** puts back the model's points after hand changes.
* **Mark reference points for accuracy**: the marking page described above. It does not show the model's points, so the marks do not copy them.

## What was NOT measured (Pending source)

* Real cheek retractor photos: Pending source. None with a clear free licence was reachable from here (npm, PyPI and GitHub only). The nearest known source is AlphaDent (DSLR intraoral photographs of 295 patients, CC BY 4.0, on Zenodo, listed in `SOURCES.md`); whether it holds retracted front views is Pending source, and Zenodo cannot be reached from the build machine. Download it on a normal computer, mark a set with the marking page and run `scripts/face-eval.mjs`.
* Real patient photos (clinic lighting, phone cameras, intraoral and extraoral sets): Pending source.
* Egyptian patients: Pending source. The 24 portraits are of US members of Congress of several origins; none is known to be Egyptian.
* Smiles with missing teeth: Pending source.
* Profile and three quarter views (head turned left or right, as opposed to tilted in the picture): not measured; the synthetic tilts turn the photo in its own plane only.
* A second marker: all marks are by one marker (the build assistant). No dentist checked them.

The marking page and `scripts/face-eval.mjs` are there so these can be measured on the clinic's own photos with patient consent.

## Alternatives

Built in, without a new package: **the straightened retry** described at the top. On the 30 degree copies it brought the face found from 19 to 25 of 25 and halved the eye and mouth corner errors; it does not fix a first run that lands on the wrong spot (one photo at 20 degrees, one with a drawn retractor).

Other models (none measured here; sizes and licences as found on 5 December 2026):

| Model | Code licence | Weights licence | Size | Runs on a processor in Node with what is installed? | How to obtain |
|---|---|---|---|---|---|
| MediaPipe Face Landmarker (Google): 478 face points including both irises, so the pupils are found directly | Apache 2.0 | The MediaPipe model cards reference Apache 2.0. A public question to Google on whether that covers redistributing the model bundle has no answer yet: Pending source | TensorFlow.js copies in the vladmandic/human-models repository on GitHub: face detector 0.54 MB, face mesh 1.48 MB, iris 2.60 MB (file sizes read from GitHub). ONNX copies: Pending source | Yes in principle with **onnxruntime-node 1.31.1, already installed** for the 3D segmentation and dictation features, if an ONNX copy of the models is used: no new package, only model files. Not tried here | ONNX copies of the MediaPipe models are published on GitHub and Hugging Face by third parties; which one to trust: Pending source |
| @vladmandic/human 3.3.6 (the same author as the current face-api), with MediaPipe face mesh and iris | MIT | MediaPipe weights as above; the models repository is MIT | package 43.7 MB unpacked; all models together 173 MB, the face ones about 4.6 MB | Its Node builds need @tensorflow/tfjs-node (native) or the WASM backend, neither installed. The browser build might run the way face-api runs now: not tried | npm. **Adding it changes package.json and package-lock.json, which the owner tests on Windows** |
| dlib 68 point shape predictor | Boost (dlib) | Trained on the iBUG 300-W data, whose licence excludes commercial use; the dlib-models README says it cannot be used in a commercial product | Pending source | Needs a native add on: no | **Not suitable** (licence) |
| InsightFace 2d106det and 1k3d68 | MIT | "ALL models are available for non-commercial research purposes only" (InsightFace model zoo) | Pending source | Would run on onnxruntime-node | **Not suitable** (licence) |

**Retracted smiles (cheek retractor photos):** no freely licensed model for landmarks on retracted smile photos was found. The closest is SegmentAnyTooth (Journal of Dental Sciences, 2025): tooth numbering and outlines on five intraoral views; its code is MIT, but the weights are under a non commercial licence and are sent by e-mail after a signed agreement, so it cannot be used in a product without a separate licence. Public labelled sets exist (for example a CC BY 4.0 tooth set on Roboflow Universe), but they are pictures with labels, not a trained model; training and checking our own model is a separate project (Pending). **The honest choice for retractor photos is hand placement with good tools**, which is now in the app: magnified view, arrow keys, reset, and the warning when the mouth is wide open.

**Choice: keep face-api with the straightened retry for ordinary front photos, and place points by hand on retractor photos.** Before replacing the model, measure MediaPipe Face Landmarker through onnxruntime-node on the clinic's own marked photos with `scripts/face-eval.mjs`, and switch only if it beats face-api on the same reference files.

Sources: [dlib-models README](https://github.com/davisking/dlib-models), [InsightFace model zoo](https://github.com/deepinsight/insightface/blob/e68b8b076fb11e9f75c87244d234385f0f318181/model_zoo/README.md), [question on the MediaPipe model licence](https://discuss.ai.google.dev/t/mediapipe-face-landmarker-license-coverage-and-third-party-hosting-clarification/197824), [SegmentAnyTooth](https://github.com/thangngoc89/segmentanytooth), [Roboflow tooth set](https://universe.roboflow.com/dental-thlau/smile-angle-detection), [vladmandic/human-models](https://github.com/vladmandic/human-models), npm registry entries for @vladmandic/human and @vladmandic/human-models.

## Limits of this measurement

* The reference is one marker's reading of enlarged photos, about 1 to 2 pixels. On the smallest faces (33 to 50 pixels between the pupils) that alone is 2% to 6% of the pupil distance, so part of the error shown is the marker's.
* The chin: the model's chin point is the lowest point of its jaw outline, which on these smiling faces sits on average 9% of the pupil distance above the lowest point of the soft tissue chin that was marked. The nose tip is on average 4.6% to the side. This is why the midline group is the worst; the midline angle (2 to 3 degrees on average) is the better measure of the midline.
* Synthetic changes are simple: the glasses frame, the dark bar and the retractor are drawn shapes. A real retractor pulls the lips and cheeks and shows both arches; the drawing does not.
* 25 real pictures is a small set. The glasses group (10 pictures) moved from good enough to weak because of one photo whose mouth corner the model and the marker place differently.
