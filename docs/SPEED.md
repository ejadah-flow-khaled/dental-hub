# Speed

Measured on 5 December 2026 on the build machine: 2 processor cores (nproc = 2), production build, the server started with `main.start()` and the sample data. The browser is Chromium through Playwright on the same machine, so it shares the 2 cores. Seconds. Cold is the first time after the server started or the first visit in a new browser; warm is the next time. Any row over 3 seconds is marked SLOW. The script is `scripts/measure-speed.py`; run it on the clinic laptop with `python scripts/measure-speed.py` while Dental Hub is running (it needs Python with Playwright and its Chromium).

Server start, from the command to `/api/health` answering: 0.57 seconds (the database already running).

| Group | What | Cold | Warm |
|---|---|---|---|
| First screen | Open the address until the login screen can be used | 0.21 | 0.09 |
| First screen | Log in until the dashboard is filled | 0.41 | 0.34 |
| Screen | Dashboard | 0.10 | 0.18 |
| Screen | Calendar | 0.07 | 0.06 |
| Screen | Patients list | 0.10 | 0.09 |
| Screen | Patient file | 0.09 | 0.08 |
| Screen | Finances | 0.11 | 0.11 |
| Screen | Analytics | 0.63 | 0.55 |
| Screen | Lab orders | 0.18 | 0.21 |
| Screen | CRM | 0.05 | 0.05 |
| Screen | Settings | 0.05 | 0.04 |
| Screen | Design studio list | 0.05 | 0.06 |
| Screen | Logs | 0.05 | 0.03 |
| X-ray | Open a panoramic radiograph in the viewer | 0.13 | 0.09 |
| X-ray | Open a periapical in the viewer | 0.12 | 0.09 |
| X-ray | Open a DICOM sensor image | 0.17 | 0.11 |
| X-ray | Open the CBCT (64 slices) in the slice viewer | 0.77 | 0.19 |
| X-ray | Open the 3D scan (STL) in the 3D viewer | 0.61 | 0.12 |
| AI | Panoramic restorations detector (YOLO26m, installed here) | 0.81 | 0.49 |
| AI | Dense material detector (rules) | 0.10 | 0.09 |
| AI | Bone level from three clicks | 0.06 | 0.06 |
| AI | CBCT segmentation by density rules (64 slices) | 0.68 | 0.67 |
| AI | Nerve canal search (CBCT) | 0.46 | 0.29 |
| AI | Implant distances and bone thickness (CBCT) | 0.15 | 0.09 |
| AI | Crown fit on the scan | 0.01 | |
| AI | Crown check (contacts, bite, room, undercut) | 0.99 | 0.83 |
| AI | Face points for smile design, per photo | 2.03 | 3.70 SLOW |
| AI | Dictation of an 11 second recording (Whisper small) | 9.07 | 6.75 SLOW |

The X-ray disease model of the owner's choice (oralxrays9-yolo26m) is not installed on this machine, so it has no row.

## The two rows over 3 seconds

**Face points: SLOW.** Cause: the face model runs on the processor in plain JavaScript (no graphics card, no native add on), about 2 seconds per photo on 2 cores. A tilted head or a missed face is straightened and run a second time (round 8), so those photos take about 4 seconds. The warm figure is the median of six calls that include tilted test copies; a straight photo stays near 2 seconds. Nothing was changed: a faster engine for this model needs a new package (the TensorFlow.js WebAssembly engine), and the package files are frozen.

**Dictation: SLOW by nature.** Whisper small turns 11 seconds of speech into text in 6.75 seconds when warm (about 0.6 seconds per second of speech), and 9.07 seconds the first time, when the model is loaded. It is faster than the speech itself, but any recording longer than about 5 seconds takes over 3 seconds. The default model stays Whisper small until the owner measures medium and large-v3-turbo, as he asked.

## One measurement that did not repeat

The first run, right after the build machine restarted, gave 4.44 seconds from login to the filled dashboard. The server answered each call of the dashboard in 0.01 to 0.12 seconds even then, and three later runs gave 0.40 to 0.42 seconds. The cause was the machine's own cold start (disk caches empty after the restart), not the app. On a laptop that just booted, expect the first login to be slower for the same reason.
