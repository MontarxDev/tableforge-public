# Third-party content licenses

## Rules content (D&D System Reference Documents)

Tableforge ships the official D&D 5e rules only as published in Wizards of the Coast's
System Reference Documents, which are licensed under CC-BY-4.0. It includes no Player's Handbook,
Dungeon Master's Guide or Monster Manual text beyond what the SRDs contain.

### SRD 5.2.1 (2024 rules) — catalog `dnd.srd521.ccby.v1`

This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at https://www.online-sheet.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

- PDF: https://media.online-sheet.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf
  (sha256 `8974902d109d6e63672d7c490bde9ccf052410503d9cfa768237154fbc5e3d87`), linked from https://www.online-sheet.com/srd

### SRD 5.1 (2014 rules) — catalog `dnd.srd51.ccby.v1`

This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.

- PDF: https://media.online-sheet.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf
  (sha256 `2504d2a0abb0a4d491a939be4f17910a2dde0312570ab8d208080225ccf0a1f0`)

Both SRDs ask licensees to use the attribution statement above and to add no other attribution to
Wizards of the Coast, so Tableforge shows exactly these statements and nothing else. You can see them in
each catalog's `ATTRIBUTION.md` and `manifest.json` (`attribution`), at `GET /api/catalogs/attribution`,
and in the app under **About & credits**.

**Changes made (CC-BY 4.0 §3(a)(1)(B)):** the SRD text was converted to JSON entities and rule chunks,
monster and shapechanger form stat blocks were split into separate records, obvious extraction typos
were corrected, and the data was annotated with page numbers and slugs.

## Structured data: 5e-bits/5e-database

Some structured fields (spell components and damage tables, monster action objects, equipment
properties, class level tables) come from https://github.com/5e-bits/5e-database at commit
`a6212beb4b278917c2cff41c2b04c4ef4f3e0d6f`. Every entity was cross-checked against the official PDFs;
where they disagree, the PDF wins. The SRD content in that dataset is the CC-BY-4.0 material above, and
the database's code and structure are MIT:

```
MIT License

Copyright (c) [2018-2020] [Adrian Padua, Christopher Ward]

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Rebuilding

`scripts/srd/fetch-sources.sh` downloads both PDFs (and checks their hashes), checks out the pinned
5e-database commit, extracts SRD 5.2.1 with PyMuPDF (`scripts/srd/extract_srd521_pdf.py`) and runs
`scripts/srd/build-catalogs.mjs`. The build writes `VERIFY.md` into each catalog, listing every
place where data was filled from or corrected against the PDF.
