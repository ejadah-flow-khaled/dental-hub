# Dictation in Arabic and English

"Dictate a note" records the dentist in the browser and sends the sound to the clinic's own server. The server turns it into text with Whisper, corrects dental words, and the dentist checks the text before it is split into the visit note fields. The sound is held in memory for the length of the request, is not stored, and does not leave the server. Nothing is bought and no outside service is used.

Written 5 December 2026. Every figure below was measured on the build workspace unless it says "Pending source".

## 1. Model sizes

| Size | On disk | Where the files came from here | Licence | Result on the Arabic recording (section 3) |
|---|---|---|---|---|
| Whisper small (8 bit ONNX) | 239 MB | npm package `sts-whisper-small`, a third party copy of the Xenova ONNX export | MIT (Whisper by OpenAI, code and weights). The licence on the export page itself: Pending source | The only size good enough for Arabic. The default |
| Whisper base (8 bit ONNX) | 78 MB | npm package `sts-whisper-base` | MIT, as above | Too weak for Arabic |
| Whisper tiny (8 bit ONNX) | 43 MB | npm package `sts-whisper-tiny` | MIT, as above | Not usable for Arabic |
| Whisper medium (8 bit ONNX), Whisper large-v3-turbo (8 bit ONNX) | Pending source (printed by the install command) | Hugging Face only (`node scripts/fetch-models.mjs --only speech --speech medium` or `--speech large-v3-turbo`). Not obtainable on the build workspace, so not run there | MIT (Whisper), Pending source for the exports | Not measured yet: run `scripts/speech-eval.mjs` on the clinic computer (section 4) |

Why no larger size: the build workspace reaches only npm, PyPI and GitHub. Hugging Face and the OpenAI download host are closed there. The whole npm registry search and the full list of PyPI package names (958,016 names, read on 5 December 2026) were searched: no package carries Whisper medium or large-v3-turbo files, and no package carries an Arabic or Egyptian fine tune. An Egyptian Arabic fine tune of Whisper medium is listed on Hugging Face (`MAdel121/whisper-medium-egy`); its licence, its quality and whether it exports to the ONNX layout used here: Pending source.

On the owner's computer, where Hugging Face opens, a larger model in the same layout (an `onnx/encoder_model_quantized.onnx` and `onnx/decoder_model_merged_quantized.onnx` with `config.json`, `generation_config.json`, `vocab.json`, `merges.txt`, `added_tokens.json`) can be tried without changing code: put the folder anywhere and start the server with `DH_SPEECH_DIR=<folder>`, then measure it with the command in section 4. Expected memory and speed of medium and large-v3-turbo on a clinic processor: Pending source.

## 2. Help for dental words (no paid service, all on the server)

1. Hint words. Before it listens, the model is given a short list of dental words in Egyptian spelling (in `server/models/manifest.json`), the clinic's own words, and up to 12 of the clinic's procedure names. A hint can also hurt: on a near silent stretch a model can "hear" the hint itself, so a short text that is only a piece of the hint is dropped. IT switches the hint words on or off in Settings, Clinic profile, Dictation.
2. Word correction (`server/src/core/dentalfix.ts`), after the model wrote its draft. Every corrected word is shown to the dentist in the dialog, and pressing it puts back what the model wrote. Nothing is changed silently. Only clear cases are changed:
   - words that are not ordinary Arabic words (بانوراما, زيركون, كومبوزيت, إيماكس ...) are matched by their sound skeleton: letters that sound alike are made one (ض and د, ظ ذ and ز, ث ص and س, ط and ت, ج ق غ and ك), long vowels are dropped;
   - words that are also ordinary words (ضرس heard as درس, العقل heard as العاقل, الجراح heard as القرار, سحب heard as صاحب, تقويم heard as التقيم ...) are changed only next to a tooth number or a dental word such as تحت, فوق, خلع, عصب, حشو. "هو حضر الدرس امبارح" is left alone;
   - two dental words heard as one are split (تاكزركن becomes تاج زيركون), and a letter that slid onto the next word is put back (وحش وقديم becomes وحشو قديم);
   - a spoken heading heard without its article before a comma gets it back (علاج، becomes العلاج،), so the note is split into the right fields;
   - English dental words with a small slip are corrected (zirconea becomes zirconia).
   IT switches the correction on or off in the same place.
3. Tooth numbers. Number words after ضرس or سنة (الضرس ستة وتلاتين) become the FDI number (36), only when it is a real tooth, and the same number named again later in the note too. An age (عنده ستة وتلاتين سنة) or an amount (خمسة وعشرين جنيه) is left alone. Whisper small already writes most numbers as digits.
4. The clinic's own words. In Settings, one word per line; to teach how the model mishears a word, write it after an equals sign: `إيماكس = ايماكص, اي ماكس`. They are added to the hint words and used by the correction.

## 3. Measured on a real Egyptian Arabic dictation

The recording: the owner's own voice, 48.3 seconds, normal speed, a visit note with the terms حشو، عصب، تاج، زرعة، تقويم، أشعة بانوراما، ضرس العقل (12 term occurrences, 87 words). It is not in the repository and never will be. Processor: Intel Xeon at 2.10 GHz, 2 cores, shared with other work at the time, so times vary by about a third between runs (small: 32 to 53 seconds for this recording).

Scoring (`server/src/core/arscore.ts`): before comparing, alef forms, ta marbuta and ha, ya and alef maqsura, short vowel marks, tatweel, Arabic and Western digits are unified, and number words count the same as digits. "Words right" is the share of the 87 words heard exactly right after that. WER is the word error rate, CER the character error rate. "Terms" counts the 12 dental term occurrences heard right.

| Size | Hint words | Seconds per minute of sound | Peak memory of the process | Words right / WER / CER as written by the model | After the word correction | General rules only |
|---|---|---|---|---|---|---|
| small | off | 51 | 2.5 GB | 54.0% / 48.3% / 14.5%, terms 4 of 12 | 83.9% / 18.4% / 5.8%, terms 11 of 12 | 79.3%, terms 10 of 12 |
| small | on | 51 | 2.7 GB | 60.9% / 39.1% / 12.2%, terms 7 of 12 | 82.8% / 17.2% / 5.8%, terms 12 of 12 | 81.6%, terms 12 of 12 |
| base | off | 25 | 1.1 GB | 32.2% / 69.0% / 25.4%, terms 0 of 12 | 47.1% / 54.0% / 20.5%, terms 5 of 12 | 46.0%, terms 5 of 12 |
| base | on | 30 | 1.2 GB | 40.2% / 62.1% / 24.8%, terms 4 of 12 | 49.4% / 52.9% / 21.8%, terms 7 of 12 | 49.4%, terms 7 of 12 |
| tiny | off | 14 | 0.7 GB | 16.1% / 83.9% / 55.8%, terms 0 of 12 | 16.1% / 83.9% / 56.0%, terms 0 of 12 | 16.1%, terms 0 of 12 |
| tiny | on | 14 | 0.8 GB | 13.8% / 86.2% / 66.0%, terms 0 of 12 | 16.1% / 83.9% / 65.6%, terms 0 of 12 | 16.1%, terms 0 of 12 |

Peak memory is the highest memory of the measuring process, model loading included; the server holds the model once for all dictations.

Through the app, end to end (`scripts/check-stt-ar.py`, the same recording played into the page as a microphone, Whisper small, hint words and correction on): the page sends the speech in pieces cut at pauses, so the text is a little worse than above: 75.9% of words right, WER 24.1%, CER 8.1%, terms 11 of 12, 16 corrected words shown in the dialog. All the text was there 32.6 seconds after Stop. The note was split into complaint, findings, diagnosis (التهاب عصب في 36), treatment (سحب عصب في 36، وبعدين تاج زيركون، حشو كومبوزيت ل27، وخلع ضرس العقل عند الجراح) and next visit, saved as a visit note and read back through the API. With pieces of at least 6 seconds the same run gave 71 to 75%; pieces now wait for a pause after at least 12 seconds.

What the numbers mean, honestly:

1. One speaker and one recording. Accuracy for other dentists, other microphones, a noisy clinic, or faster speech: Pending source. A second recording with a different text, ideally by another dentist, is needed for a fair figure.
2. The word correction was written while looking at this recording's mistakes: the lists of known mishearings (for example بنورامه, زركن, ازباع, متفون) and the pairs (ضرس العقل, أشعة بانوراما, عند الجراح, سحب عصب) came from it, so "after the word correction" is optimistic on this recording. The column "general rules only" leaves out the lists of known mishearings, but the pair rules stay, so it is still not a fair figure.
3. What still goes wrong: ordinary words heard wrong (الساقعة as السعهة, على اليمين as ليمين, في الفك as فالفاك), a word left out at a cut between pieces, and the article added or dropped (تقويم as التقويم). The dentist must read the text.
4. Whisper is a general speech model, not trained on dental speech and not a medical device.

## 4. Measure a new recording with one command

```
npm run build
node scripts/speech-eval.mjs <recording> <reference.txt> --lang ar
```

The recording can be wav, mp3, m4a, ogg, opus, webm, flac or aac (ffmpeg reads it; a plain 16 bit wav needs no ffmpeg). `reference.txt` holds exactly what was said. By default every installed size is tried with the hint words off and on. Options: `--models small,base` or a model folder path, `--hints on|off|both`, `--hint-file <file>`, `--words <file>` (the clinic's words, one per line, `word = heard1, heard2`), `--out <file.json>`. It prints the table of section 3 per size, the text before and after correction, every corrected word, and every mistake left, and writes the same as JSON next to the recording.

End to end in the app: start the server, then `python3 scripts/check-stt-ar.py <recording> <reference.txt> ar` (DH_BASE for another address). It saves a visit note on a sample patient and prints its fields.

A test that runs only where a real model and a real Arabic recording exist: `DH_AR_RECORDING=<recording> DH_AR_REFERENCE=<reference.txt> npm test`.

## 5. Install

`node scripts/fetch-models.mjs --only speech` installs Whisper small (about 250 MB). `--speech base` or `--speech tiny` choose another size; `--speech-source npm` takes the same files from the npm copies when Hugging Face cannot be reached. Restart the server afterwards.

## 6. Idle machine, larger sizes, and the original text (added 5 December 2026, sixth round)

Measured again with nothing else running on the build workspace (2 cores, Intel Xeon at 2.10 GHz), Whisper small on the owner's recording: 36.5 seconds per minute of sound with hint words off and 38.6 with hint words on, so faster than speech on an idle machine. Accuracy as in section 3 (54.0% and 60.9% of words right as written by the model; 79.3% and 81.6% with the general correction rules only, which are not made from this recording; 10 and 12 of 12 dental terms).

Larger sizes: the owner asked for Whisper medium and large-v3-turbo. Both are now offered by the install command (Hugging Face only) and the engine reads both layouts (large-v3-turbo uses 128 mel bands, read from its own settings, and one tokenizer.json, now read as well as the older vocab.json, merges.txt and added_tokens.json; a test checks that both give the same tokenizer). Neither could be downloaded on the build workspace (Hugging Face and the OpenAI download host are closed there; no copy exists on npm or PyPI), so neither was run there. Their size on disk, speed and accuracy are Pending source until they are measured on a computer that can open Hugging Face:

    node scripts/fetch-models.mjs --only speech --speech medium
    node scripts/fetch-models.mjs --only speech --speech large-v3-turbo
    npm run build
    node scripts/speech-eval.mjs dictation-ar-1.ogg reference.txt --lang ar

speech-eval prints the table for every installed size and ends with a choice made by the owner's rule: faster than speech on an idle computer (under 60 seconds per minute of sound) and at least 5 points more words right than small, judged on the general correction rules only. If no size meets both, it says so and the numbers decide.

The original text: every dictated visit note now keeps what the speech model wrote, exactly as written, in the note (`encounters.dictation_original`, with the model, the language and the list of corrected words in `dictation_meta`). It is written once with the new note and cannot be changed afterwards, even when the dentist edits the note; the visit note shows it under "What the speech model wrote, before any correction". The corrected words stay visible to the dentist in the dictation dialog, each one can be put back with one press.
