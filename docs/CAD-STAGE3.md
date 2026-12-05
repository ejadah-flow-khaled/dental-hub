# Restoration design, stage 3: crown shape proposal

Module 19, item 3 asks for: "proposal of crown designs from a tooth library, editable in the browser, exported as STL. Recommend whether to license an engine or build."

This page says what this version does, what it does not do, and gives the recommendation.

## What this version does

1. **Tooth library.** 28 crown shapes, one for every permanent tooth except the wisdom teeth. They are cut from the BodyParts3D teeth that are already in this repository (CC BY 4.0, see `SOURCES.md`). The files are in `web/public/crowns/` and the app serves them itself. Size: 1,051 KB for all 28, between 542 and 1,010 triangles each. A wisdom tooth uses the second molar of the same side, and the screen says so.
2. **Proposal by rules, on the server.** `POST /api/cad/propose` takes the saved margin points, the insertion direction and the tooth number. The code is in `server/src/core/cad3.ts`. The rules are:
   - Centre: the area centre of the margin outline.
   - Axis: the insertion direction. Without one, the direction the margin plane faces, with a warning that the crown may be upside down.
   - Size: the cervical outline of the library crown is stretched to the width and the depth of the margin. Width and depth are measured along the long and the short direction of the margin, seen along the axis. The height uses the average of the two scales.
   - Turn: the long direction of the crown outline is laid on the long direction of the margin. There are two ways round. The one whose outline lies closer to the margin points is kept.
3. **Numbers on the screen.** Margin width and depth in scan units, the scale against a natural tooth, and the largest gap between the scaled crown edge and the margin points.
4. **Warnings in plain words.** Fewer than 6 margin points. No insertion direction. Margin points far from one plane. Scale outside 0.6 to 1.6. Margin almost round, so the turn is a guess. Insertion direction far from the direction the margin plane faces. Wisdom tooth replaced by a second molar.
5. **Editing in the browser.** Sliders move the crown along the long side of the margin, across it and along the insertion direction, turn it about the axis, and change its size and its height. One button turns the crown over, one goes back to the proposal.
6. **Saving.** "Save the crown with the design" stores the proposal, the adjustments and the final 4 by 4 matrix inside the design. Every save raises the version number of the design.
7. **STL.** "Download the crown as STL" writes a binary STL in the coordinates of the scan, so it opens in the right place on top of the scan in any dental design software.
8. **Lab.** "Send the crown file to the lab" uploads the same STL to the design files of this design as the next numbered file version (the path stage 2 already uses) and creates a lab order that names the file and repeats that nothing was checked.

The screen always shows this line: "Shape proposal from a generic tooth library, fitted to your margin line by rules. Contacts, bite and thickness are not checked. The lab or the dentist finishes the design."

## What this version does NOT do

- It is not AI. No model is trained or run. The same input always gives the same output.
- It does not change the crown to fit the neighbouring teeth or the bite. The check below measures contacts, bite and room for the material, and says what it found. Nobody but the lab or the dentist reshapes the crown.
- It does not build the fitting surface. The STL is the outer shape only, open at the margin. It has no inner surface, no cement gap and no margin thickness.
- It does not follow a curved margin. The library crown ends in a flat cut and the margin of a real preparation is curved. The largest gap number shows how far apart they are.
- It does not know which side is the cheek and which end is mesial. The rule chooses between two turns by the gap alone. On a nearly round margin the turn is a guess, and the user turns the crown with the slider.
- It is not a finished clinical design and must not be milled or printed as it is.

## Check the crown: contacts, bite, room for the material, undercut

The proposal itself checks nothing. A second button, "Check the crown", measures the placed crown against the scans of the patient. The code is in `server/src/core/cad4.ts` (pure functions) and `server/src/modules/cad4.controller.ts` (`POST /api/cad/check`, permission `designs.view`, inside the clinic wall). It reads STL scans only.

The screen always shows: "Checked by distances on the scan. Not a design. The lab or the dentist corrects the crown."

### What goes in

- The adjusted crown: the library crown with the saved 4 by 4 matrix, or a crown STL from the patient file (for example a design from the lab).
- The scan of the prepared jaw: the scan of the design.
- Optional: a scan of the opposing jaw as a second file of the same patient, already in its bite position. **We do not align bites.** Intraoral scanners export both jaws in their bite position; the check takes them as they are.
- Two points the dentist double clicks on the neighbouring teeth ("Mark neighbour 1", "Mark neighbour 2"). Nothing is separated automatically: the neighbour is the part of the scan connected to the clicked triangle within 0.6 margin widths of the click.
- The prepared tooth is the part of the scan inside the margin line seen along the insertion direction, from a little below the margin up, in connected pieces that reach down to within 0.3 margin widths of the margin. The last rule leaves out opposing teeth when one file holds both jaws, as the anatomy atlas does.
- Millimetres in one unit of the scan (1 for an intraoral scan; the sample atlas needs 100). A margin narrower than 3 mm or wider than 16 mm at that scale gives a warning.

### Definitions (all distances in millimetres)

| Check | How it is measured | Verdict |
|---|---|---|
| Contact, per neighbour | Points on the crown surface (corners and face centres). For each, the closest point of the neighbour; the distance is negative when the crown point lies behind the neighbour's surface (the neighbour's surface turned to face the crown). The smallest value is the contact number, and its place on the crown is shown | Too tight below minus 0.05, open above 0.1, touching between |
| Bite | From each point of the biting side of the crown (surface facing the insertion direction), a line along the insertion direction to the opposing scan. The nearest crossing counts; negative means the crown reaches into the opposing teeth. The smallest value is the bite number | High below minus 0.05, in contact up to 0.1, no contact above |
| Room for the material | From each crown point, a line inwards along the crown surface normal to the prepared tooth. The nearest crossing is the room at that point. This is the space between the outer surface and the prepared tooth, not the wall of a finished crown, which also loses the cement gap | Thin where below the material minimum; "comes through the crown" when the least value is below 0 |
| Undercut (a warning) | From a point of each triangle of the prepared tooth, a line along the insertion direction. If it meets the prepared tooth again, that triangle is hidden from the insertion direction. The share is by area | Warning when more than 2 percent is hidden |

Material minimums (editable on the screen):

- Zirconia 0.8 mm: 3M Chairside Zirconia quick start guide, minimum wall thickness 0.8 mm (https://multimedia.3m.com/mws/media/1733887O/3m-chairside-zirconia-quick-start-guide.pdf). Other zirconias differ.
- Lithium disilicate 1.0 mm: Ivoclar IPS e.max CAD monolithic solutions, minimally invasive crowns 1 mm or more (https://zoolu.ivoclar.com/en/p/all/all-ceramics/ips-emax-system-technicians/ips-emax-cad/ips-emax-cad-monolithic-solutions).
- Metal ceramic 1.5 mm and other material 1.0 mm: Pending source.
- Contact limits (0.05 and 0.1) and bite limits (0.05 and 0.1): Pending source. Design software shows these as colour maps (for example https://wiki.exocad.com/wiki/index.php/Visualizing_contacts_and_occlusions) without published default numbers. Every limit can be typed over on the screen.

### On the screen

Numbers and a verdict for each neighbour, the bite, the room for the material and the undercut; the source of the material minimum; and coloured spots on the model: large spots where the crown meets each neighbour (green touching, amber open, red too tight), red or green spots where the bite is high or in contact, pink where the room is below the minimum, purple where the prepared tooth is hidden from the insertion direction, blue on your clicks. Without an opposing scan the screen says: "No scan of the opposing jaw was added, so the bite cannot be checked."

"Save the check with the design" stores the numbers (not the spots) inside the crown of the design, which is a new design version, and sets the checked flags. A later change of the crown, the margin, the neighbours, the opposing scan, the material, the scale or a limit marks the saved check as out of date.

### Rules here, a model or a CAD engine elsewhere

Done here by rules (distances on meshes): measuring contacts, bite clearance, room for the material and undercuts on scans that the dentist has already placed and marked.

Needs a model or a CAD engine, not done here:

- Reshaping the crown to close or open a contact, to lower a high cusp or to thicken a thin wall (free form deformation with constraints, as dental CAD suites do).
- Separating teeth on the scan automatically (segmentation of the intraoral scan; a trained model).
- Aligning the two jaws into the bite (registration of the bite scan; scanner software does this today).
- The inner surface of the crown with a cement gap, and following a curved margin.

Kinds of tools for those parts, with prices Pending source: desktop dental CAD suites with automatic adaptation (exocad DentalCAD, 3Shape Dental System, inLab), cloud AI design services that return a finished crown (3Shape Automate, Dentbird Crown), intraoral scan segmentation models (open research models, or the scanner vendor's own software), and geometry libraries for a narrow in house tool (libigl, CGAL, Manifold).

### What was measured

- `server/src/test/cad4.test.ts`, 5 tests on meshes built in the test: a crown 8 by 6 by 6 with neighbours at a gap of 0.2 (open), an overlap of 0.1 (too tight) and a gap of 0.05 (touching); the same scan at 0.1 mm per unit; opposing teeth at a clearance of 0.3, an overlap of 0.2 and 0.04; a prepared tooth with 1.0 of room on the sides and 1.5 on top (enough for 1.0, thin for metal ceramic), a taller one that comes 0.3 through the top; a straight prepared tooth with no undercut and one that widens towards the top with every wall hidden (share worked out from the areas, to 0.001); opposing teeth in the same file left out; the unit warning; bad input; STL in and out; and through the app: scans from the patient file, a crown file or a library crown, refusals, reception refused, another clinic refused, and saving as a new version.
- `scripts/check-cad4.py`, a browser run on the sample atlas (tooth 36, neighbours 35 and 37, the upper teeth cut out as the opposing scan, 100 mm per unit), in English and in Arabic. On this unprepared set of teeth the library crown overlaps both neighbours (0.43 and 0.46 mm, too tight), clears the upper teeth by 2.0 mm, has the natural tooth coming 0.07 mm through it (the tooth is not prepared, so this is right), and 32 percent of the natural tooth is hidden from the insertion direction (the bulge of the crown above the neck).
- Known limit: a line that runs exactly through an edge of a triangle is not counted. The undercut lines start at an uneven point of each triangle to avoid this on regular meshes.

## How the library was made

`node scripts/make-crown-library.mjs` builds everything again from the files in the repository.

- Each tooth is cut by one flat plane at a fixed share of its length, measured from the biting edge: 0.36 for molars, 0.37 for premolars, 0.39 for canines, 0.42 for incisors. These are the same shares the tooth chart pictures use. A real cervical line is curved, so this is a simplification.
- The crown is moved to its own frame: the origin is the centre of the cut outline, z points at the biting edge, x runs along the arch, y points to the cheek or lip.
- Sizes are in millimetres on the assumption that one unit of the atlas file is 100 mm. Under this assumption the upper central incisor crown is 11.9 mm high and 9.1 mm wide, which is about 10 to 20 percent larger than textbook averages. The exact factor of the atlas file: Pending source.
- Because of that, the sample scan in the demo data (the same atlas, not a patient scan) is not in millimetres. A proposal on it gives a scale near 0.01 and shows the scale warning. That warning is correct. Real intraoral scans are in millimetres.

## Checks that were run

- `server/src/test/cad3.test.ts`, 6 tests: an ellipse and a circle of known size in a tilted plane (centre, axis, size, turn, gap), every warning, the library files, the address with permissions, and saving the adjusted crown as a new version.
- `scripts/check-cad3.py`, a browser run: the margin is the real cervical outline of tooth 36 of the sample scan. The proposed crown lands on the real crown of that tooth with a largest gap of 0.00085 scan units on a margin 0.116 wide (0.7 percent). The downloaded STL is a whole binary STL with 937 triangles, at the margin, the right way up.

## License an engine or build: recommendation

**Recommendation: do not build a full crown design engine. Keep this rule based proposal as the free first step inside the app, and connect a licensed design engine or a design service for the finished crown.**

Reasons not to build:

- A crown that can be milled needs contact adaptation, bite adaptation against the opposing scan, minimum thickness control, a cement gap, an inner surface cut from the preparation scan, and margin following. Each one is a hard geometry problem. As a set they are, by our estimate, years of work for a specialised team.
- In many countries software that designs a dental restoration is regulated as a medical device. Building it means carrying that burden. Regulatory status for Egypt and for each export market: Pending source.
- Dental labs already own design software and trust it. Stage 2 of this module (export for the lab, design files back as versions) already fits that way of working.

The kinds of engines a clinic or a lab would license:

| Kind | What it is | Examples by name | Price |
|---|---|---|---|
| Desktop dental CAD suite | Full design software on a workstation in the lab or the clinic. The dentist or technician designs by hand with library teeth and automatic first proposals | exocad DentalCAD, 3Shape Dental System, Dentsply Sirona inLab, Medit design apps, Blender for Dental | Pending source |
| Cloud AI design service | A scan and a prescription go up, a designed crown comes back, usually paid per design | 3Shape Automate (https://3shape.com/automate), Dentbird Crown by Imagoworks (https://imagoworks.gitbook.io/dentbird-crown/welcome) | Pending source |
| Outsourced design by people | A design centre designs the crown in its own software and returns an STL | Many regional design centres. Names for Egypt: Pending source | Pending source |
| Geometry libraries to build on | Free building blocks for mesh work, if a narrow tool is ever built in house (for example a cement gap offset) | three.js (MIT, already used here), libigl, CGAL, Manifold. Licence terms of each for commercial use: Pending source | Free or Pending source |

Whether any of these vendors offers a programming interface that this app is allowed to call, and on what terms: Pending source. This must be asked of each vendor in writing before any integration is planned.

Suggested order of work:

1. Now: use stage 2 and stage 3 together. The clinic marks the margin, gets a shape proposal for the talk with the patient and the lab, and sends scan, prescription and proposal to the lab. The lab finishes in its own software.
2. Next: ask two cloud design services and one desktop suite vendor for integration terms and prices. Compare cost per crown with the price the lab charges for design today.
3. Only if the numbers support it: connect one service through the same lab file path, so a returned design becomes a numbered version that a dentist approves.

## Files

- `scripts/make-crown-library.mjs`: builds the library.
- `web/public/crowns/`: 28 STL files and `index.json`.
- `server/src/core/crownlib.ts`: generated list of the cervical outlines.
- `server/src/core/cad3.ts`: the proposal rules.
- `server/src/modules/hub.controller.ts`: `POST /api/cad/propose`.
- `web/src/pages/Cad.tsx`, `web/src/pages/Viewer3D.tsx`: the screen.
- `web/src/ar_cad3.ts`: Arabic texts.
- `server/src/test/cad3.test.ts`, `scripts/check-cad3.py`: checks.
- `server/src/core/cad4.ts`, `server/src/modules/cad4.controller.ts`: the crown check and `POST /api/cad/check`.
- `web/src/ar_cad4.ts`: Arabic texts of the check screen (server sentences are in `web/src/ar_srv.ts`).
- `server/src/test/cad4.test.ts`, `scripts/check-cad4.py`: checks of the crown check.
