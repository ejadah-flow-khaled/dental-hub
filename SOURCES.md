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

## 5. Our own work

The DICOM reader, the 2D image viewer, the charts and every screen are code written for this project. There is no drawn tooth, drawn X-ray or drawn smile left in the product.

## 6. AI models and analysis engines

Recorded here: every engine that analyses radiographs, where it came from, its licence and how it runs. Nothing is sent outside the clinic's computer and nothing was bought.

### Inside the product

| Engine | What it is | Source | Licence | How it runs | Known accuracy |
|---|---|---|---|---|---|
| Panoramic findings model, file `server/models/pano-findings-yolo26m.onnx` (78 MB) | A trained detector (YOLO26m, 20 million parameters). Six classes on panoramic pictures: crown or bridge, root canal filling, caries, impacted tooth, filling, root remnant | https://github.com/SubGlitch1/DentalXrayAI, commit 5b8b126 of 27 November 2026, file `best.pt`. Converted here to ONNX with Ultralytics 8.4.227, input 640 by 640 | Repository: Apache 2.0. Training pictures: the author states CC BY 4.0 (Roboflow "dental-iyn0e", version 1). Training framework Ultralytics: AGPL 3.0. Pending source: whether AGPL applies to these weights, and the dataset licence page, which could not be opened from the build machine | Inside the browser with onnxruntime-web (MIT), on the processor, no graphics card needed. The model file is served by the clinic's own server | Author's test on 284 pictures: overall precision 0.69, recall 0.72. Recall by class: crowns 0.94, impacted 0.87, fillings 0.86, root canal 0.76, root remnant 0.54, caries 0.32. Not measured by us. The author states it is not a medical device |
| Dense material detector | Brightness rules written by us in `web/src/ai.ts`. Marks very dense areas (metal fillings, crowns, implants, posts, root fillings). No training | Own code | Own code | Inside the browser | Not measured. Confidence is capped at 60% on screen |

Before opening the downloaded `best.pt`, its contents were scanned: it holds only model layers and numbers, no other program code.
To remove the trained model, delete the folder `server/models/`. The app then offers the rule engine only.

### Found, not used

| Model | Why not |
|---|---|
| YOLO11 nano detector for panoramic pictures on Hugging Face (caries, periapical lesion, impacted tooth) | Trained on DENTEX, whose dataset page says CC BY-NC-SA (non commercial). Hugging Face could not be reached from the build machine |
| OralGuard weights (caries, deep caries, periapical lesions, impacted teeth) | Same DENTEX licence question. Its author says every prediction is flagged uncertain |
| DentYOLOX (code on GitHub) | Code only, trained on DENTEX, no weights checked |

### Not found with a usable licence

Bone loss, periapical lesions, implants as their own class, nerve canal outline, missing teeth and tooth numbering. No free model that may be used commercially and could be downloaded was found for these. The app says so on screen.
