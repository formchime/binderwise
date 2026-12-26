# Changelog

## 0.2.3

- The bundle row in the Pro area and in More from FormChime now offers the Obsidian Pro Bundle as a clear alternative: six Pro licenses, including Binderwise Pro, US$39 once. Buying Binderwise Pro on its own stays US$12. The README Pro section says the same.

## 0.2.2

- Settings adds the US$39 six-plugin bundle (Binderwise, Sheetwise, Importwise, Passagewise, Streakwise and Docxwise; US$39 once instead of US$76) as a plain row in the Pro area for free users and in More from FormChime, which also links Sheetwise. No popup.
- The free-user line under the import offer also mentions Sheetwise (Excel/CSV). Nothing is loaded from the internet and nothing is tracked.

## 0.2.1

- README screenshots show an imported project, the free preview, and a Pro note.
- The plugin listing and settings use the author name FormChime.
- See Binderwise Pro in the import preview keeps the preview open, so Import still writes the project.
- After a free import that left out Pro-only items, the completion notice adds one line saying what Binderwise Pro keeps, with See Binderwise Pro and Don't show again. At most once per session, never when Pro is on, and never again after Don't show again.
- Free users see one line pointing to Importwise and Passagewise. Nothing is loaded from the internet and nothing is tracked.

## 0.2.0

- The import preview now names the project, splits Draft vs Research counts, and shows a binder tree with word counts before anything is written.
- Draft notes can end with Previous, Manuscript order and Next links, in binder order. Each note can carry a `word_count` property. Both are on by default and can be turned off in settings.
- The manuscript-order note lists scene and word totals, and opens after import (the first note still opens if that option is off).
- When a free import finds synopses, labels, status, keywords, document notes or snapshots, the preview shows short samples of what Pro would keep. Nothing extra is written.

## 0.1.2

- License activation and validation requests now send the `Polar-Version: 2026-10` header, so they keep using the current Polar API version after Polar switches unversioned requests to 2027-01 on January 11, 2027. No change to license behavior.

## 0.1.1 – 2026-12-16

- Binderwise Pro is on sale: US$12 once, through the checkout on formchime.com. Settings shows **Buy Pro** outside Japan, and license keys can be activated.
- README: install from Obsidian's community directory (Settings → Community plugins → Browse → Binderwise), or by hand from the GitHub release.

## 0.1.0 – 2026-12-16

First version.

- Import Scrivener 3 and Scrivener 2 projects from a zip backup (desktop and mobile) or a `.scriv` folder (desktop).
- Binder folders become folders, documents become Markdown notes, in binder order, with optional `01`, `02`… numbering.
- Keeps bold, italic, underline, strikethrough, nested lists, Heading styles, footnotes, web links and pictures. Research PDFs, images and media are copied as files.
- A manuscript-order note lists the Draft documents in binder order.
- Preview before writing: counts of notes, folders and files, the target folder, and what the free version leaves out. When the project has Pro-only content, the preview says how much and offers **See Binderwise Pro**.
- Pro (not on sale yet): synopsis, label, status, keywords and custom metadata as properties; document notes; inline annotations and linked comments as CriticMarkup; internal links as wikilinks; snapshots.
- Never overwrites: an existing project folder gets a numbered copy.
- License keys use the same Polar check as Importwise. Checkout is switched off and no Polar product exists yet, so Pro stays locked.
