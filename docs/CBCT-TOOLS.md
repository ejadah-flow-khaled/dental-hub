# CBCT tools beside implant planning

Three tools sit in section 5 of the implant planning panel of the CBCT viewer: the panoramic curve with its pictures, bone thickness on the cheek and tongue sides, and an automatic attempt to find the nerve canal of the lower jaw. Every tool says on the screen:

**An estimate by rules. Not measured on a patient scan. Check it on the slices.**

All numbers below were measured on volumes made by code (in `server/src/test/cbct2.test.ts` and `scripts/measure-cbct2.mjs`) and on the geometric test phantom (`scripts/make-phantom-cbct.py`). None of them comes from a patient scan. They show that the rules do what they say on clean shapes; they do not show how the rules behave on real jaws.

The maths is one file, `server/src/core/cbct2.ts`, used by the server and by the browser, so what the screen draws and what the server measures follow the same rules.

## 1. The panoramic curve

**How it is made.** The dentist clicks 5 to 15 points along the middle of the arch on an axial slice, or presses "Suggest the arch". A smooth line (centripetal Catmull-Rom, so it does not overshoot or loop) passes through the points and is sampled every 0.5 mm.

**Suggest the arch (a rule, labelled as a suggestion).** On the axial slice shown: the voxels at or above the bone level, the largest piece of them that hangs together, then rays from the middle of that piece every 3 degrees; each ray gives the middle of the first stretch of bone it crosses. The points are put in order starting after the widest gap (the open back of the arch) and 12 are kept, evenly spread. The dentist corrects them or clicks his own.

**Cheek side.** At each place of the curve the cheek side is the side away from the centre of the clicked points (one side for the whole curve, the side most places agree on). The tongue side is the other side. The screen says so next to every picture and table.

**The panoramic picture.** One column for each 0.5 mm of the curve, one row for each slice, the highest slice at the top. Each value is the mean of the scan along a line at right angles to the curve, over a slab read every 0.5 mm. The slab is 10 mm by default: an assumption shown on screen, which the dentist can change from 0 to 40 mm.

**Cross sections.** The plane at right angles to the curve at a chosen distance from its start, 15 mm to each side, read every 0.2 mm, tongue side on the left and cheek side on the right, with its distance from the start in mm. The dentist picks it with a slider or by clicking the panoramic picture, and can keep up to 4 sections side by side.

**Where it is saved.** In the implant plan itself (a design of kind "implant"): `curve { points, slab, suggested }`, `foramina`, `refs`, `width_levels`, `cheek_warn` and `levels`. All of these are optional, so plans saved before them open as before.

**Measured.**

| Check | Result |
|---|---|
| The curve through 9 points on a circle of 15 mm | passes within 0.26 mm of every clicked point; length within 0.4 mm of the true 36.65 mm; steps of 0.5 mm within 0.02 mm |
| Panoramic picture against a separate count (greyAt of the implant check), every column and row, slabs 0, 4, 10 and 20 mm | largest difference 5.8e-5 grey values |
| Suggested arch on the phantom (slice at 12 mm) | 12 points; distance from the middle line of the U: mean 0.43 mm, largest 2.21 mm (the end points, where the rays cross the bone at a slant) |
| Suggested arch on a made U | every point inside the bone, most within 0.5 mm of its middle |

## 2. Bone thickness on the cheek and tongue sides

**Rule.** At chosen depths below the crest (default 1, 3, 5 and 7 mm, measured along the implant), along the line at right angles to the implant in the plane of the implant and the cheek direction, from the implant surface outwards until the grey value falls below the bone level and stays below it for 0.4 mm. The place where it fell (blended between samples every 0.05 mm) is the edge. Without an implant, the dentist places a vertical reference line by clicking the top of the bone on a cross section, and the widths are measured from that line.

**The crest.** The dentist clicks the top of the bone on a cross section ("Mark the crest"). Near the chosen implant the click becomes that implant's crest (projected on its centre line); elsewhere it places a vertical reference line. Without a crest mark the depths start at the implant's entry point, and the table says so.

**Bone level.** The same rule as the segmentation (Otsu's method with four classes on the histogram; the bone level is the second cut), or the segmentation's own levels when it was run, or a level the dentist types. The rule expects air, soft tissue, bone and teeth in the scan. On a made volume with only soft tissue and bone, the four class rule cut the soft tissue in two and gave a useless level (315 on a scan of 300 and 1400); the screen asks the dentist to type the level on such a scan.

**Warning.** A thickness under 1.5 mm on the cheek side shows in red. **Pending source** for the 1.5 mm: we chose it. A literature review in Compendium (October 2021, https://compendiumlive.com/2021/10/significance-of-facial-bone-thickness-after-dental-implantations-in-healed-ridges-a-literature-review/) cites only Spray et al. for a benchmark (1.8 to 2 mm of initial buccal bone kept the ridge) and concludes that no minimum facial bone thickness has been verified. The dentist can change the number.

**Where it shows.** On the cross section (green lines, red under the warning, the mm written at the end of each line), in the table of the panoramic view, in the implant plan's distance table after "Measure" (computed on the server from the slices), and in the printable report.

**Measured** (made ridge whose cheek side narrows with depth, implant 4 mm wide; error against the drawn shape):

| Voxel | Noise (grey values) | Largest error, cheek side | Largest error, tongue side |
|---|---|---|---|
| 0.25 mm | 0 | 0.13 mm | 0.13 mm |
| 0.4 mm | 0 | 0.00 mm | 0.10 mm |
| 0.25 mm | 60 | 0.13 mm | 0.12 mm |
| 0.4 mm | 60 | 0.03 mm | 0.12 mm |
| 0.5 mm | 60 | 0.28 mm | 0.26 mm |

Against the edge as it lies after cutting the shape into voxels (half a voxel past the last voxel inside the bone) the error stays within 0.13 mm at 0.25 mm voxels (tested). On the phantom, beside a 4 mm implant in the left leg: 0.6 mm on each side at all four depths, the true value (the leg is 13 voxels, 5.2 mm wide). Swapping the side of the arch centre swaps the cheek and tongue numbers (tested).

## 3. Nerve canal: automatic attempt

**Rule (written on the screen).**
1. Cross sections at right angles to the curve every 1 mm, 8 mm to each side, read every 0.25 mm.
2. In each section, a dark place (below the bone level) counts when bone closes it in at least 6 of 8 directions within 2.5 mm.
3. Score from 0 to 1: closed directions out of 8, times the darkness inside against the wall (as a share of the gap between the soft tissue and bone levels), times how centred the place is between opposite walls. The best 6 places per section are kept, at least 1 mm apart.
4. The path is the best chain through the sections by dynamic programming: each place adds its score minus 0.35, a jump costs 0.2 per mm, starting or stopping a run costs 0.3, and a jump of more than 1.5 mm between sections is not allowed. "Nothing here" is allowed in any section.
5. A canal is reported only for a run of at least 8 mm with a mean score of 0.5 or more. Otherwise the screen says plainly: "No canal was found by the rule. Trace it by hand on the slices."

**Where it searches.** With two foramen marks (one near the mental foramen, one near the mandibular foramen), between them along the curve, from 10 mm below the lower mark to 10 mm above the higher one, giving one canal. Without marks, each half of the curve (side A from the start, side B from the end), from 40 mm below the curve height to 5 mm above it. The server refuses a search that would load more than 60 million voxels and asks for the two marks.

**How it enters the plan.** The found path goes into the plan as a canal marked "automatic, check it", drawn dashed in yellow. No distance uses it until the dentist presses "Accept"; the dentist can also press "Edit by hand" (it becomes the dentist's own canal) or remove it. Every nerve distance says whether it was measured to the dentist's canal or to the automatic one accepted by the dentist, on screen and in the report. The width estimate (twice the median distance from the centre to the wall) becomes the canal width, which the dentist can change.

**Measured** on a made jaw leg (bone, soft tissue, air, a tooth, a canal along a known curved and rising path, between two foramen marks; error is the distance from each found point to the true centre line in the section plane; 28 sections):

| Voxel | Noise | Canal width | Found on | Mean error | Largest error | Same jaw without canal |
|---|---|---|---|---|---|---|
| 0.25 mm | 25 | 2 mm | 28 of 28 | 0.11 mm | 0.25 mm | not found |
| 0.4 mm | 25 | 2 mm | 28 of 28 | 0.14 mm | 0.32 mm | not found |
| 0.5 mm | 25 | 2 mm | 28 of 28 | 0.14 mm | 0.28 mm | not found |
| 0.25 mm | 150 | 2 mm | 28 of 28 | 0.11 mm | 0.24 mm | not found |
| 0.25 mm | 25 | 1 mm | 28 of 28 | 0.11 mm | 0.25 mm | not found |
| 0.4 mm | 60 | 2 mm, spongy bone 900, canal 500, wall 1300 | 28 of 28 | 0.10 mm | 0.31 mm | not found |
| 0.4 mm | 100 | 2 mm, spongy bone 900, canal 500, no wall | 28 of 28 | 0.16 mm | 0.56 mm | not found |
| 0.4 mm | 150 | 2 mm, spongy bone 900, canal 500, no wall | 28 of 28 | 0.32 mm | 0.67 mm | not found |

Width estimate: 2.3 mm for a 2 mm canal, 1.9 mm for 1.5 mm, 1.3 mm for 1 mm. A search takes 0.1 to 0.5 s on these volumes.

On the phantom without foramen marks, on the suggested curve: side A 17 sections, mean error 0.18 mm, largest 0.40 mm; side B 16 sections, mean error 0.18 mm, largest 0.23 mm (true canals at x = 12 and 39.2 mm, z = 7.6 mm, 1.2 mm wide and 2.8 mm high; `python3 scripts/make-phantom-cbct.py --canal-truth` prints them). Through the app, on DICOM slices uploaded in the test, the answer equals the search run in memory.

**What these numbers do not show.** The made volumes have smooth bone with random noise. A real mandible has marrow spaces, thin or missing canal walls, nutrient canals, the mental foramen opening, and metal artefacts. Each of these can make a dark place closed in by bone that is not the canal, or break the canal into pieces. Published automatic methods on real scans use statistical shape models or deep learning trained on labelled scans (a systematic review, https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8744855/, covers seven studies: five deep learning, one statistical shape model, one not described); this rule is neither, and its accuracy on patient scans is unknown. Pending source for any claim of clinical accuracy.

## 4. Honesty on screen

- Section 5 of the planning panel and the panoramic view start with: "An estimate by rules. Not measured on a patient scan. Check it on the slices."
- The suggested arch is labelled a suggestion until the dentist changes it.
- The slab default, the cheek side rule and the warning number (Pending source) are written next to the pictures and tables.
- The automatic canal is dashed, labelled "automatic, check it", left out of every distance until accepted, and named as automatic in the distance table and the report.
- The viewer's caption says that only the canal attempt and the suggested arch are automatic, and both are estimates to check.

## 5. Checks

- `server/src/test/cbct2.test.ts` (8 tests): the curve, the panoramic picture against a separate count, cross sections, widths at each level, the side naming, the plan check (automatic canal unused until accepted, widths with and without the curve), the canal path within tolerance and a plain "not found", the suggested arch, and through the app: bad input, permissions (no login, no designs permission, a radiology centre), the wall between clinics, and the plan saved with its curve and automatic canal.
- `scripts/check-cbct2.py en|ar`: the same steps in a real browser on the phantom, with screenshots, no browser errors, and no text without Arabic.
- `node scripts/measure-cbct2.mjs` (after building the server): prints the tables above.
