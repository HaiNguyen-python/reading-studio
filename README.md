# Reading Studio (reading.haiedutech.com)

A PDF reader for research reading and academic reading skills, by HaiEduTech.

- PDF reading with pdf.js (bundled in `vendor/pdfjs`, Apache-2.0): continuous pages, zoom, outline, search.
- Highlights in four colours and notes; export to Markdown.
- Select text → translate into Vietnamese, explain, look up a word, ask a question.
- Summaries of a page, a range of pages or the whole document (research aim, method, findings, limitations).
- Questions about the document answered with page numbers.
- Learn: key academic words, comprehension questions, summary practice with feedback; saved words with flashcard review.
- Vocabulary page: spaced flashcards (keys 1–4, word-first or meaning-first), five practice games (meaning quiz, word quiz, fill the gap with the sentence you read, spelling, listen and write), American English IPA for every word (CMU Pronouncing Dictionary, data/ipa-us.txt, built with tools/build-ipa.py), pronunciation, filters, personal notes, CSV and Anki export. No AI calls.
- Related reading from OpenAlex and a reading list.
- Citations (js/cite.js), like a reference manager: citation details for every document (filled in from a DOI via Crossref, a DOI or ISBN found on the first pages is offered), references and in-text citations in APA 7, MLA 9, Chicago author-date, Harvard, IEEE and Vancouver, printed page numbers (page offset), quotes copied with their citation, notes exported with citations, tags, library search in titles, authors, tags and inside highlights and notes, a Cite page with the whole reference list (copy with italics for Word / Docs, BibTeX, RIS, CSL-JSON export, import of .bib / .ris files from Zotero, Mendeley or EndNote, add by DOI, duplicates flagged).
- Reading time, daily goal and streak.

Everything is stored in the browser (IndexedDB). When the reader is signed in, the library syncs to the account
(table `reading_sync`) and PDFs up to 200 MB go to the private Storage bucket `reading-files` (`<user id>/<doc id>.pdf`, or 25 MB parts `<doc id>.partN.pdf` for bigger files,
haiedutech repo migration `0064_reading_files_storage.sql`), so they open on the reader's other devices (`js/files.js`). AI tools call the HaiEduTech Edge Function `reading-ai`
(in the haiedutech repo: `supabase/functions/reading-ai`, migration `20261209120000_reading_ai_usage.sql`) and need a
HaiEduTech account (single sign-on through haiedutech.com/sso).

## Develop

No build step. Serve the folder, for example `npx serve .`, and open http://localhost:3000.
After changing files run `node tools/build-sw.mjs` to refresh the service worker. Tests: `npm test` (Playwright).

## Deploy

GitHub Pages from `main`, root folder, custom domain `reading.haiedutech.com` (CNAME file).
DNS: CNAME `reading` → `hainguyen-python.github.io`.

## 2.1 (2026-12-30): documents open on every tablet and phone
- pdf.js legacy build: the normal one needs iPadOS 17.4 or newer, so older iPads could not open any PDF.
- Big PDFs are read piece by piece from the stored file (js/pdf.js openPdf); tablets keep fewer page pictures in memory.
- A stored copy that Safari cannot read is downloaded again; clear messages and a Try again button.
- Articles up to 600,000 characters are saved to the account.
