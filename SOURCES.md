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

Nothing trained is inside the product. No model file is bundled, and none is in the commit history.

| Engine | What it is | Source | Licence | How it runs | Known accuracy |
|---|---|---|---|---|---|
| Dense material detector | Brightness rules written by us in `web/src/ai.ts`. Marks very dense areas (metal fillings, crowns, implants, posts, root fillings). No training. It is assistive detection, not a diagnosis | Own code | Own code | Inside the browser | Not measured. Confidence is capped at 60% on screen |

Also own code, with no model: the bone level measurement (three clicks by the dentist), the Steiner cephalometric analysis, the implant distance check and the oral health score.
`onnxruntime-web` (MIT) stays in the product as the slot for a future trained model. It runs nothing today.

### Found, not used

| Model | Why not |
|---|---|
| Panoramic findings model from https://github.com/SubGlitch1/DentalXrayAI (YOLO26m, six classes, commit 5b8b126 of 27 November 2026) | The repository is Apache 2.0, but the model was trained with Ultralytics, whose licence is AGPL 3.0, and Ultralytics states that models trained with it carry that licence. This product will be sold, so the model was removed from the product and erased from the commit history. Its author also states it is a research project and not a medical device |
| YOLO11 nano detector for panoramic pictures on Hugging Face (caries, periapical lesion, impacted tooth) | Trained with Ultralytics (AGPL 3.0) on DENTEX, whose dataset page says CC BY-NC-SA (non commercial). Hugging Face could not be reached from the build machine |
| OralGuard weights (caries, deep caries, periapical lesions, impacted teeth) | Same DENTEX licence question. Its author says every prediction is flagged uncertain |
| DentYOLOX, https://github.com/zhiqin1998/DentYOLOX | The code is Apache 2.0. No trained dental weights are published in the repository, only instructions to train on your own data |

### Not found with a usable licence

Caries, bone loss, periapical lesions, implants as their own class, nerve canal outline, missing teeth and tooth numbering. No trained model under Apache 2.0 or MIT, trained on data that allows commercial use, and downloadable, was found for these. The app says so on screen. A deeper search is running and its result will be added here.

If a research model is ever added, it will be written here and on the analysis screen as research grade and not a medical device.
