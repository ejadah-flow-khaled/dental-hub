# Sources of every picture, radiograph and 3D model

Rule of this project: a file goes inside the product only when its licence clearly allows commercial use (public domain, CC0, CC BY, CC BY-SA). Anything else is listed as "reference only" and is not in the product. Nothing was bought.

Checked on 5 December 2026.

## 1. Inside the product

| What | Files | Source | Licence | Changes made |
|---|---|---|---|---|
| Periapical radiographs (24) | `server/sample-media/periapical/pa-01.jpg` to `pa-24.jpg` | Torres Mendez F, Davila Pérez CE, Delgado Lozano M, Mariel-Cardenas J, Torres-Galván JC. "Intraoral Radiographic Database for Periapical Lesions, Restorations, and Tooth Decay Detection", Mendeley Data v1, Autonomous University of San Luis Potosí. https://data.mendeley.com/datasets/znby8r7bvc/1 (doi:10.17632/znby8r7bvc.1) | CC BY 4.0. Licence and "anonymized" wording read on the dataset page | Greyscale, top 5 percent cropped (acquisition date line), saved as JPEG |
| DICOM samples (6) | `server/sample-media/dicom/sensor-01.dcm` to `sensor-06.dcm` | Same dataset as the row above | CC BY 4.0 | Same crop, then wrapped in a DICOM file by this project. No pixel size is written, because the source gives none |
| Panoramic radiographs (12) | `server/sample-media/panoramic/pano-01.jpg` to `pano-12.jpg` | Khurshid Z, Waqas M, Faridoon F, Porntaveetus T, Trachoo V. "Annotated OPG Dataset for Dental Fillings, Prostheses (Crowns & Bridges), Endodontic Treatments, Endodontic Posts, and Dental Implants", Mendeley Data v1, 2025. https://data.mendeley.com/datasets/mdvs6mjgf2/1 (doi:10.17632/mdvs6mjgf2.1) | CC BY 4.0 as stated by the mirror below. **Pending source:** the Mendeley page did not show its licence box when it was opened for this check. Open the page and confirm the licence before any public use. If it is not CC BY, delete the `panoramic` folder and run `npm run seed` again | Stretched from the 640 x 640 training copy back to the 2:1 film shape, bottom 4 percent cropped (label strip), JPEG |
| 3D teeth model | `server/sample-media/3d/teeth-atlas.glb`, `teeth-atlas.stl` | BodyParts3D, © The Database Center for Life Science. https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html | CC BY 4.0 ("licensed under CC Attribution 4.0 International") | glTF simplified and compressed by the mirror below, STL exported by this project. It is an anatomy atlas, not a scan of a patient, and the app says so |
| Tooth pictures in the tooth chart and gum chart (84) | `web/public/teeth/b*.png`, `l*.png`, `o*.png` | Rendered by this project (`scripts/render-teeth.py`) from the BodyParts3D teeth above | CC BY 4.0 | Each of the 28 teeth rendered from the cheek side, the tongue side and the biting surface. Wisdom teeth and milk teeth reuse the nearest tooth, shown smaller |
| Crown library for restoration design, stage 3 (28 crowns) | `web/public/crowns/*.stl`, `web/public/crowns/index.json`, `server/src/core/crownlib.ts` | Made by this project (`scripts/make-crown-library.mjs`) from the BodyParts3D teeth above | CC BY 4.0 | Changes: each of the 28 teeth was cut by one flat plane at a fixed share of its length (molars 0.36, premolars 0.37, canines 0.39, incisors 0.42 from the biting edge) and only the crown side was kept; the crown was moved to its own frame and scaled to millimetres on the assumption that one atlas unit is 100 mm (exact factor: Pending source). Outer surface only, open at the cut. Wisdom teeth reuse the second molars. Generic shapes, not patient data |
| Test recording for speech to text (1) | `server/sample-media/audio/kennedy-ask-not.wav` | 11 seconds of President John F. Kennedy's inaugural address of 20 January 1961. Taken from the whisper.cpp project, file `samples/jfk.wav` (https://github.com/ggerganov/whisper.cpp) | Public domain: a speech by a United States president in office, a work of the federal government. Which office or broadcaster made this particular recording: Pending source | Unchanged: 16 kHz, one channel, 16 bit, 352 KB. Used only by the tests and by `scripts/speech-proof.mjs`. It is not shown in the app and is not a patient recording |
| Face photo for the smile design tool (1) | `server/sample-media/photos/portrait-astronaut.jpg` | NASA portrait of astronaut Eileen Collins, from the NASA Great Images database (https://flic.kr/p/r9qvLn). Taken from the scikit-image package 0.26.0 (PyPI), where it is the test picture `astronaut.png` | Public domain. scikit-image states: "No known copyright restrictions, released into the public domain" | Saved as JPEG, 512 by 512 pixels, 61 KB. Not a patient: the seed shows it in the Gallery of one sample patient under the title "Sample portrait for the smile design tool (NASA, public domain, not a patient)" |

Where the files were downloaded from: the build machine of this project can only reach GitHub, so the files were taken from the public mirror https://github.com/Abdalrahim-FPX/dentiq-media (folders `gym/periapical-intraoral`, `gym/opg-treatments`, `anatomy3d/v1`), whose README names the sources and licences above. The mirror keeps scaled WebP copies, so the pictures here are below the original resolution.

Attribution is shown inside the app: every sample study carries its credit line in the viewer title.

The radiographs are real, published as anonymised by their authors. In this product they are attached to made up patient names. They are samples, not records of those names.

## 2. Licence checked and usable, but not inside the product yet

These allow commercial use. They are not bundled only because their hosts cannot be reached from the build machine, or because of size. Download them on a normal computer and add them through the Xrays or Gallery tab.

| What | Source | Licence | Size |
|---|---|---|---|
| Intraoral photographs, 295 patients, DSLR | AlphaDent, Sosnin et al. https://zenodo.org/records/16582489 | CC BY 4.0 (read on the Zenodo page) | 4.9 GB |
| Panoramic radiographs, 598 | Panoramic radiography database, Universidad Nacional de Asunción. https://zenodo.org/records/4457648 | CC BY 4.0 (read on the Zenodo page). The page says nothing about anonymisation | 482 MB |
| Tooth outlines for the same 598 panoramics | Humans in the Loop, Teeth Segmentation Dataset. https://humansintheloop.org/resources/datasets/teeth-segmentation-dataset/ | CC0 1.0 | |
| Intraoral 3D scans (STL), 4 cases | "Intraoral 3D scanner dataset". https://www.kaggle.com/datasets/ttorpe/intraoral-3d-scanner-dataset | CC BY 4.0 (as shown on Kaggle) | 1.1 GB |
| CBCT plus intraoral scans, 300 patients | "3D multimodal dental dataset based on CBCT and oral scan". https://figshare.com/articles/dataset/26965903 | CC BY 4.0 (as shown on Figshare) | 54.6 GB |
| Panoramic and CBCT, STS-Tooth | Wang et al., Scientific Data 2025. https://zenodo.org/records/10597292 | CC BY 4.0 as stated on its Hugging Face card. Pending source: confirm on Zenodo | large |
| Front portraits used only to measure the smile design face points, 24 (docs/SMILE-LANDMARKS.md) | Official portraits of members of the US Congress, unitedstates/images on GitHub, mostly 450 by 550 pixels. The exact list with download addresses is `scripts/face-eval-refs.json`; `scripts/face-eval-fetch.mjs` downloads them | Public domain, US government works: the project README says the Government Publishing Office assured them all photos are public domain; the project's own files are CC0 | about 4 MB together. Kept out of the repository on purpose |
| Lateral cephalograms, 1,000 | Aariz, Khalid et al., Scientific Data 2025. Figshare doi:10.6084/m9.figshare.27986417 | CC BY 4.0 as stated by the mirror. Pending source: Figshare page did not open. Left out on purpose as well: a side view of the skull shows the face profile | |

No free smile design set (before and after photos, in the style of SmileCloud) with a clear commercial licence was found. Pending source. AlphaDent above is the nearest: real clinical tooth photographs, not before and after pairs.

## 3. Reference only. Not in the product, because the licence forbids commercial use or is unclear

| What | Licence | Link |
|---|---|---|
| Teeth3DS+ and 3DTeethLand intraoral scans, 1,800 scans | CC BY-NC-ND 4.0, commercial use needs a separate licence | https://github.com/abenhamadou/3dteethseg22_challenge |
| DENTEX panoramic radiographs | Paper says CC BY, dataset card says CC BY-NC-SA 4.0. Treated as non commercial | https://arxiv.org/abs/2305.19112 |
| Open-Full-Jaw, jaw models from CBCT | CC BY-NC-SA 4.0 | https://github.com/diku-dk/Open-Full-Jaw |
| AKUDENTAL panoramic radiographs | CC BY-NC-SA 4.0 | https://github.com/melihoz/AKUDENTAL |
| Panoramic Dental X-rays With Segmented Mandibles | CC BY-NC 3.0 | https://data.mendeley.com/datasets/hxt48yk462/2 |
| Dental caries in bitewing radiographs | CC BY-NC 3.0 | doi:10.17632/4fbdxs7s7w.1 |
| PhysioNet Multimodal Dental Dataset (CBCT, panoramic, periapical) | Restricted data use agreement | https://physionet.org/content/multimodal-dental-dataset/ |
| PRAD-10K periapical radiographs | By application only | https://github.com/nkicsl/PRAD |
| MeshSegNet sample scans | Only the code is MIT. No licence is stated for the scans | https://github.com/Tai-Hsien/MeshSegNet |
| Wikimedia Commons thumbnails in the mirror | Each file has its own licence, and the mirror does not carry that list, so none was used | |

## 4. Software added for pictures and 3D

| Library | Use | Licence |
|---|---|---|
| three.js | 3D viewer for STL, PLY, OBJ and glTF, and rendering the tooth pictures | MIT |
| @vladmandic/face-api 1.7.15 (npm), with TensorFlow.js 4.22.0 inside it | Face and smile landmarks for the smile design tool, on the server. See section 6 | MIT. TensorFlow.js: Apache 2.0 |
| jpeg-js 0.4.4 (npm) | Used by the automated tests only, to open the sample face photo. Not used by the running product | BSD 3 Clause |
| nodemailer 10.6.3 (npm) | Sends email from the system through the clinic's own mailbox (SMTP). See docs/MESSAGING.md | MIT No Attribution (MIT-0), read in the package |
| imapflow 2.12.2 (npm) | Reads the clinic's own mailbox over IMAP for the inbox and for delivery failures. See docs/MESSAGING.md sections 11 and 12 | MIT, read in the package |
| mailparser 3.15.2 (npm) | Reads the headers of incoming mail (names, encoded subjects, reply headers) in the running product, and whole messages in the automated tests | MIT, read in the package |
| smtp-server 3.21.9 (npm) | Used by the automated tests and by `scripts/fake-mail-server.mjs` only: a stand in mail server on the same machine. Not used by the running product | MIT No Attribution (MIT-0), read in the package |
| Marching cubes lookup tables, in `server/src/core/mctables.ts` (written by `scripts/make-mc-tables.mjs`) | The two classic tables of the marching cubes method (Lorensen and Cline 1987, as tabulated by Paul Bourke), used to build the 3D surfaces of the CBCT segmentation. Copied from the three.js package, file `examples/jsm/objects/MarchingCubes.js`. The method itself is our own code | MIT (three.js) |

## 5. Our own work

The DICOM reader, the 2D image viewer, the charts and every screen are code written for this project. There is no drawn tooth, drawn X-ray or drawn smile left in the product.

CBCT test phantom: `server/sample-media/cbct-phantom/phantom-001.dcm` to `phantom-064.dcm`, 64 slices of geometric shapes written by `scripts/make-phantom-cbct.py`. It is not a patient and not taken from any dataset. It exists only so the slice viewer and the CBCT segmentation can be tried.

CBCT segmentation by density rules, the surface builder, the reader of DICOM slices on the server and the engine that runs a 3D network in overlapping windows are own code (`server/src/core/segrules.ts`, `mcubes.ts`, `volread.ts`, `seg3d.ts`). The automated tests write a tiny stand in network at run time (`server/src/test/tinyonnx.ts`): it is one step with an answer known in advance, not a trained model, it is not stored in the repository as a model file, and it is never offered to users.

## 6. AI models and analysis engines

The full table of every model considered, with licences, limits and install steps, is in `docs/AI-LICENSING.md`. Read it before installing a model.

Decision of the owner, 5 December 2026: the product is used inside his own clinics only and is not sold or distributed, so research licences (AGPL 3.0, non commercial data) are accepted and models are chosen by accuracy.

No model weights are inside the repository or its history, and none are in any zip. They are downloaded on the clinic's own server by `node scripts/fetch-models.mjs` into `server/models/`, which git ignores. One exception, by its nature: the small face landmark model of the smile design tool (two weight files, 0.55 MB together) sits inside the npm package `@vladmandic/face-api`, so `npm install` brings it; it is still not in the repository, its history or a zip. All trained models run inside the Dental Hub server on the processor, with `onnxruntime-node` (MIT), and the face model with the TensorFlow.js that its package carries. No picture leaves the clinic.

### Engines the product knows

| Engine | What it is | Source | Licence | How it runs | Known accuracy | Status |
|---|---|---|---|---|---|---|
| Panoramic disease detector, key `oralxrays9-yolo26m` | YOLO26m, 1280 pixels, nine classes: apical periodontitis, decay, wisdom tooth, missing tooth, dental filling, root canal filling, implant, porcelain crown, ceramic bridge. Research model, not a medical device | https://huggingface.co/EuricoGVP/YOLO26_Dental_Detection, `best.pt`, 44.1 MB | AGPL 3.0 or later for code and weights (read on the model card). Training pictures OralXrays-9: no licence on the card, access granted by its authors, Pending source | On the server, converted once to ONNX by the fetch script. Default threshold 0.35 | Author's test on 2,000 pictures: precision 0.874, recall 0.881, mAP50 0.919 overall. Decay 0.810, 0.762, 0.848. Apical periodontitis 0.722, 0.676, 0.747. Not measured by us | Installed by the fetch script. Not installed and never run on the build machine, which cannot reach Hugging Face |
| Panoramic restorations detector, key `pano-findings` | YOLO26m, 640 pixels, six classes: crown or bridge, root canal filling, caries, impacted tooth, filling, root remnant. Research model, not a medical device | https://github.com/SubGlitch1/DentalXrayAI, commit 5b8b126, `best.pt`, 44,041,881 bytes, sha256 64dd90b669c7eff78fe4fed0289a4df58d35b9e7d91e910098ca6b649dfe59ab | Repository Apache 2.0. Trained with Ultralytics (AGPL 3.0). Training pictures stated as CC BY 4.0 by its author, Pending source | On the server, converted once to ONNX by the fetch script. Default threshold 0.25 | Author's test on 284 pictures, recall by class: crowns 0.94, impacted 0.87, fillings 0.86, root canal 0.76, root remnant 0.54, caries 0.32. Not measured by us | Installed by the fetch script. Installed and run on the build machine: 0.6 to 0.85 seconds per picture on 2 processor cores |
| Face landmarks for smile design, key `face-api-tiny-68` | Tiny face detector followed by a 68 point face landmark network. Gives the two pupil centres, the two mouth corners, four midline points (between the eyes, nose tip, upper lip centre, chin) and the two lip lines. A general face model, not a dental model and not a medical device | npm package `@vladmandic/face-api` 1.7.15, https://github.com/vladmandic/face-api. The two weight files are inside the package (`tiny_face_detector_model.bin` 193,321 bytes, `face_landmark_68_model.bin` 356,840 bytes) and come from https://github.com/justadudewhohacks/face-api.js | MIT for the code and the weight files (LICENSE of the npm package and of the original project). TensorFlow.js inside the package: Apache 2.0. Training pictures: about 14 thousand for the detector and about 35 thousand for the landmarks, as the original README states; the datasets are not named, Pending source | Inside the Dental Hub server, on the processor, in plain JavaScript on a helper thread (`server/src/core/facemodel.ts`). No native add on and no graphics card. The photo is sent as plain bytes, read in memory and not stored | Not measured on patients. On the sample portrait the pupils and mouth corners were within about 3 pixels (of 512) of the places read by eye. 1.4 to 2.2 seconds per photo on the build machine (2 processor cores) | Installed by `npm install` together with the other packages. `DH_FACE_MODEL=off` switches it off; the smile tool then works by hand |
| CBCT segmentation by density rules, method `rules` | Brightness levels from the histogram, connected bodies, a split into upper and lower when a clear gap exists, surfaces by marching cubes. Marks bone and the densest material (teeth, fillings, metal). No training. Not a diagnosis | Own code | Own code. Marching cubes tables: MIT (three.js) | Inside the server, on the processor, on a helper thread | Not measured on patient scans. Tried on shapes made here and on the geometric phantom only | Always there. Tested |
| DentalSegmentator, key `dentalsegmentator` (optional) | nnU-Net model for CBCT: upper skull, mandible, upper teeth, lower teeth, mandibular canal. Research-grade, not a medical device | Code https://github.com/gaudot/SlicerDentalSegmentator, weights Zenodo record 10829675 | Code Apache 2.0, weights CC BY 4.0, as stated on the Zenodo record, Pending source | Inside the server, on the processor, after `node scripts/fetch-models.mjs --only dentalsegmentator` turns the weights into an ONNX file | Published by its authors (Dot et al., Journal of Dentistry 2024). Not measured by us | Export step and engine written; the engine is tested with a stand in network; the real weights have not been run yet |
| Speech to text for dictation, keys `whisper-small` (default), `whisper-base`, `whisper-tiny` (optional download) | Whisper by OpenAI: an encoder and a decoder network that turn 30 second windows of sound into text, multilingual, here in 8 bit ONNX form. A general speech model, not trained on dental speech and not a medical device | Hugging Face `Xenova/whisper-small`, `-base`, `-tiny` (ONNX exports of https://github.com/openai/whisper). Copies on npm: `sts-whisper-small`, `-base`, `-tiny`. Sizes and checksums of the two network files of each size are in `server/models/manifest.json` | MIT for code and weights (LICENSE of openai/whisper, saved beside the files at install). Licence stated on the export pages: Pending source | Inside the Dental Hub server, on the processor, on a helper thread, with onnxruntime-node and our own code (`server/src/core/whisper.ts`). The sound is sent by the browser as plain samples, held in memory and not stored | Not measured on dental dictation and not tried on Arabic. On one public domain English recording: small and base 0 word errors of 22, tiny 1 to 2. One minute of speech: small 22 to 25 seconds, base 9.5, tiny 6, on 2 shared cores | Not installed by default. `node scripts/fetch-models.mjs --only speech`. Run on the build workspace of this step with the npm copies; see docs/AI-LICENSING.md section 8 |
| Dense material detector | Brightness rules written by us in `web/src/ai.ts`. Marks very dense areas (metal fillings, crowns, implants, posts, root fillings). No training | Own code | Own code | Inside the browser | Not measured. Confidence is capped at 60% on screen | Always there. The fallback when no model is installed |

Also own code, with no model: the bone level measurement (three clicks by the dentist), the angle and ruler tools, the Steiner cephalometric analysis, the implant distance check and the oral health score.

Before the SubGlitch `best.pt` was first opened, its contents were scanned: it holds only model layers and numbers, no other program code. The fetch script checks its size and checksum on every install.

### Proof pictures

`docs/screenshots/ai/proof-pano-findings-pano-11.png` and `proof-pano-findings-pano-04.png` are made by `scripts/ai-proof.py` with the SubGlitch model on two sample panoramic radiographs from the Khurshid et al. Annotated OPG Dataset (section 1 of this file; its licence is marked Pending source there). The JSON file beside each lists every box. They are suggestions from a research model, not a diagnosis. No proof exists yet with the first choice model, because its weights could not be downloaded on the build machine.

### Optional engines, not installed

| Engine | Source | Licence | Status |
|---|---|---|---|
| DentalSegmentator (CBCT: jaws, teeth, nerve canal) | Code https://github.com/gaudot/SlicerDentalSegmentator, weights on Zenodo record 10829675 | Code Apache 2.0, weights CC BY 4.0, as reported, Pending source | Server hook and `scripts/segment_service.py` are written and not tested. Needs Python with nnU-Net and in practice a graphics card. Steps in `docs/AI-LICENSING.md` |
| OralSeg | Pending source | CC BY-NC 4.0 as stated by the owner, Pending source | Manifest entry only, switched off |
| GEPAR3D, ToothXpert, PXseg | See `docs/AI-LICENSING.md` | As stated by the owner, Pending source | Gated, graphics card only, and not available, in that order |

### Software used once to convert a model

Ultralytics (AGPL 3.0), PyTorch (BSD) and ONNX (Apache 2.0) are used by the fetch script on the clinic server to turn `best.pt` into an ONNX file. They are not part of the product and are not needed to run it.
