# Phase 7 report: imaging archive, dark viewer, sharing

Built right after Phase 2, as agreed. Everything here is our own code or free open source. Nothing is licensed or paid.

## What was built

1. **Studies.** Every X-ray, photo set or scan belongs to a patient as a "study" (one visit to the X-ray machine or the camera): type, date, teeth, doctor, note, and any number of files.
2. **File storage.** Files are kept on the server's own disk, outside the database, one folder per organisation. Accepted: PNG, JPEG, WEBP, DICOM, PDF, STL, ZIP, up to 300 MB each. Other types are refused.
3. **Dark viewer.** Black background so the eye reads grey levels well. Zoom, move, rotate, mirror, invert, brightness, contrast, reset, a ruler, and side by side comparison (before and after).
4. **DICOM reader.** DICOM is the standard file format of X-ray machines. We wrote our own small reader. It opens uncompressed grey images (8 and 16 bit), reads the machine's own grey window and the real pixel size, so the ruler shows millimetres without calibration. For plain pictures the ruler is calibrated by typing one known length.
5. **Share link.** A doctor can send a link to a colleague or a lab. It works without login, shows the pictures only, shows the patient's initials and age (never the full name or phone), expires after 7 days, can be revoked at once, and every opening is logged. Only a hash of the link is stored, so a stolen database cannot reopen links.
6. **Cases.** A case groups a patient's goal (for example "Implant for 36") with status and summary. It is the hook for the later planning modules.
7. **Patient file tabs.** "Xrays" and "Gallery" now work.

8. **3D viewer.** STL, PLY, OBJ and glTF files open in a 3D view that turns, zooms and shows the mesh lines. The sample is a real anatomy atlas model, not a patient scan.

## Test checklist

1. Open a Checked In patient, tab Xrays. Cards show a small preview, type, date, teeth.
2. Open "Sensor image (DICOM)". The caption shows DICOM, the size and "0.100 mm/px".
3. Choose Ruler, drag across a tooth. The length shows in mm.
4. Choose Grey levels, drag up and down: the picture gets lighter and darker.
5. Open "Tooth 36 before and after", press Compare. Two panes, each with its own tools.
6. Press "Create share link (7 days)", copy the link, open it in a private browser window. It opens with no login.
7. Press Revoke. Reload the private window: the link no longer works.
8. Press "+ X-ray", choose a PNG or DICOM file from your computer, save. It appears as a new card.
9. Logs, User actions: the views, the upload and the link are listed.

## Automated tests

Upload, byte for byte read back, refused file type, another organisation gets 404, no login gets 401, share link opens, wrong token refused, revoke works, only the hash is stored.

## Assumptions

1. Share links last 7 days by default (1 to 30 allowed).
2. A share link shows initials and age only.
3. Files live on the server disk. A clinic that hosts in Egypt keeps them in Egypt.

## Pending source

1. CBCT (3D) volumes can be stored and downloaded, but 3D viewing is not built. The free option is Cornerstone3D (MIT licence). It needs real CBCT files to test with.
2. Compressed DICOM (JPEG 2000, JPEG lossless) is refused with a clear message. Which machines in the target clinics export compressed files is not known yet.
3. Sample pictures are now real, licensed radiographs (see SOURCES.md). They come from a mirror at reduced resolution, so sharpness on full size originals is still to be judged.
4. Legal wording a share link page must carry under the Egyptian data law.
