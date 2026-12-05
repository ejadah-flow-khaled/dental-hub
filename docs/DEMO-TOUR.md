# Demo tour

The "Tour" button in the top bar walks through seven real screens of the sample clinic, all on one sample patient. It is for showing the program on one laptop with no internet. The button is shown only in an organisation that holds the sample data (`npm run seed`, or the first start of a new install with sample data). An organisation set up for real use has no tour and no button.

The bar under the top bar shows the step, the patient, one line on what to show, and Back, Next and End the tour. It opens screens and records only. Every number on the screens is worked out by the app, as on any other day.

## The seven steps

| Step | Screen it opens | What is real, what is an estimate, what is a sample file |
|---|---|---|
| 1. Reception and the appointment | The calendar of the patient's branch, today | The visit is a real appointment of today, booked by the seed in the first free half hour of a room of the branch. On a later day the bar offers "Book today's visit", which books one the same way |
| 2. Patient file and X-rays | The patient file, X-ray tab, with the panoramic open in the viewer | The X-rays come from published, anonymised datasets (SOURCES.md); the viewer title carries their credit line. Measurements and analysis run when the dentist uses them |
| 3. Implant plan on the CBCT | The saved implant plan on the CBCT | The CBCT is the geometric phantom, not a patient, and the viewer says so. The arch was suggested by the rule, the canal found by the canal search and accepted, the implant placed at a fixed place (4 x 8 mm). Distances and bone thickness are measured by the server; every limit is written beside its number (round 8) |
| 4. Smile design | The smile design on the face photo | The photo is a NASA public domain portrait, not a patient, and its title says so. The face points come from the face model when the seed runs |
| 5. Crown check | The crown for tooth 36 with its saved check | The scan is the BodyParts3D anatomy atlas, not a patient. The crown is placed by the tooth library rules and checked by distances (contacts, bite against the upper teeth of the atlas, room for lithium disilicate, undercut). The atlas tooth is not prepared, so the check shows "too tight" and "the prepared tooth comes through the crown": these are true measurements of an unprepared tooth |
| 6. Lab order | The lab orders list, with the tour order's number in the bar | An E-max crown for tooth 36 to the sample digital lab. Its cost is the last cost the clinic paid that lab for the same item in the sample data, or 0 when there is none |
| 7. Patient portal | The portal in a new tab | A real portal login on the patient's mobile number with the sample password, shown in the bar while it still opens the login |

## When a sample file is missing

The CBCT phantom and the 3D atlas are in `server/sample-media/cbct-phantom` and `server/sample-media/3d`. In a delivered copy they come in `dental-hub-tour-media.zip`: unzip it into the same folder as the code zip before the first start. When they are missing, the seed leaves out steps 3 and 5 and prints which ones; the bar then says that the sample is not installed.

## Reset the tour

`npm run seed` rebuilds all sample data, the tour included (it deletes every sample record first). After that, open the program again and press Tour.

## Checks

- `server/src/test/tour.test.ts`: one tour patient, every record of the steps is that patient in that organisation, the portal login works, another clinic has no tour and a lab is refused.
- `scripts/check-tour.py en` and `ar`: clicks through the seven steps in a real browser and fails on any browser error, any answer of 400 or more, or any text without Arabic.
