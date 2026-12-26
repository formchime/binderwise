# Binderwise

Import a Scrivener project into Obsidian as folders and Markdown notes, in the same order as the Scrivener binder. Built for desktop and mobile. Everything is converted on your device: no Scrivener installation, no Pandoc, no account and no upload.

![Binderwise before and after](https://formchime.com/assets/obsidian-gifs/binderwise-before-after.gif)
*Before → after: Scrivener's random-ID folders become clean folders and notes in binder order inside Obsidian.*

![A Scrivener project imported as folders and notes in binder order](docs/imported-explorer.png)

![Import preview listing the synopsis, document notes and internal links that Binderwise Pro keeps](docs/preview-free.png)

![A Pro import: synopsis, label, status and keywords as note properties, document notes as a callout](docs/pro-note.png)

**Optional payments.** Importing the text, folders, formatting, footnotes, images and research files of a project is free, with no time limit. An optional one-time Pro upgrade also keeps synopses, labels, status, keywords and custom metadata, document notes, comments and inline annotations, internal links and snapshots. See [Pro](#pro) below.

## Install

In Obsidian, open **Settings → Community plugins → Browse**, search for **Binderwise**, then choose **Install** and **Enable**.

To install by hand, download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/formchime/binderwise/releases/latest), put them in `.obsidian/plugins/binderwise/` inside your vault, then enable Binderwise under **Settings → Community plugins**.

## Before you import: make a zip of the project

A Scrivener project is a folder whose name ends in `.scriv`.

- **Easiest, and the only way on Mac and on phones:** in Scrivener, choose **File → Back Up → Back Up To…**, tick **Back up as zip file**, and save the zip. Then copy the zip to the device where your vault is.
- **Windows:** you can also pick the `.scriv` folder itself.
- **Mac:** a `.scriv` project looks like a single file in Finder, so use a zip backup.

Binderwise reads Scrivener 3 and Scrivener 2 projects. Scrivener 1 projects are not read; open one in Scrivener 3 first, which updates it.

## How to use it

1. Run **Binderwise: Import a Scrivener project** from the command palette, or click the ribbon icon.
2. Choose the zip backup on this device, the `.scriv` folder (desktop), or a zip that is already in your vault. You can also right-click a `.zip` file in the file explorer and choose **Import as Scrivener project**.
3. Check the preview. It names the project, splits Draft and Research counts, lists how many notes, folders and files will be created, shows a binder tree with word counts, and says where the files will go. Anything the free version leaves out is listed, with short samples of the Pro-only material.
4. Press **Import**. After import, the manuscript-order note opens so you can jump into any scene.

What you get:

- One folder per project, named after the project. Inside it, the binder becomes folders and notes, with `01`, `02`… in front of names so the file list keeps Scrivener's order. You can turn the numbers off in settings.
- A note named `<project> - manuscript order.md` that lists the Draft (manuscript) documents in binder order, as links, with scene and word totals.
- Previous, Manuscript order and Next links at the end of each Draft note, so you can read in binder order. You can turn these off in settings.
- A `word_count` property on each note. You can turn this off in settings.
- PDFs, images and other research files copied into the matching folders.
- Nothing is overwritten. If the project folder already exists, the new import goes into `<project> 2`.

## What gets imported

| Scrivener | In your vault | Free | Pro |
| --- | --- | :-: | :-: |
| Binder folders, Draft, Research and other folders | Folders | ✓ | ✓ |
| Documents | One note per document | ✓ | ✓ |
| Bold, italic, underline, strikethrough | `**bold**`, `*italic*`, `<u>`, `~~strike~~` | ✓ | ✓ |
| Bulleted and numbered lists, nested | Markdown lists | ✓ | ✓ |
| Paragraph styles named Heading 1–6 or Title | `#` headings | ✓ | ✓ |
| Footnotes (RTF footnotes, Scrivener inline footnotes, linked footnotes) | `[^1]` footnotes | ✓ | ✓ |
| Web links | Markdown links | ✓ | ✓ |
| Pictures in the text (PNG, JPEG) | Saved as attachments, linked | ✓ | ✓ |
| PDF, image and media items in Research | Copied as files | ✓ | ✓ |
| Word count of each document | `word_count` property | ✓ | ✓ |
| Draft reading order | Previous / next links on Draft notes | ✓ | ✓ |
| Synopsis | `synopsis` property | | ✓ |
| Label, status, keywords (including nested keywords) | `label`, `status`, `keywords` properties | | ✓ |
| Custom metadata | One property per field | | ✓ |
| Include in Compile, created and modified dates | Properties | | ✓ |
| Document notes | A "Document notes" callout at the end of the note | | ✓ |
| Inline annotations and linked comments | CriticMarkup comments, `{>>…<<}` | | ✓ |
| Links between documents in the project | Wikilinks to the imported notes | | ✓ |
| Snapshots | Notes in a `Snapshots` folder inside the project folder | | ✓ |

Markdown characters in your text, such as `*`, `_`, `#`, `[`, `$` and `|`, are escaped, so text never turns into formatting, tags or links by accident.

Not imported: text colours, fonts, highlights, tables drawn in Scrivener (not checked against a real project with tables yet), corkboard or outline view settings, collections, compile settings, and comments stored in separate files in Scrivener 3 if the file uses a layout Binderwise does not recognise.

## Pro

Binderwise Pro is a one-time purchase of US$12 (plus tax where it applies), with no subscription. Details and the buy button are on the [Binderwise page](https://formchime.com/binderwise/#pro). It adds the Pro rows in the table above. Each Pro feature can be switched off in settings. The free features will stay free.

When a project you import has synopses, metadata, document notes, comments, internal links or snapshots, the preview says how many, shows short samples of that material, and offers **See Binderwise Pro**. Choosing it keeps the preview open so Import still writes the project. The free import still writes only the text.

Pro will not be sold in Japan. After you buy, Polar emails you a license key; paste it into the plugin's settings and press **Activate**. One key works on up to 5 devices.

Or choose the [Obsidian Pro Bundle](https://formchime.com/obsidian-bundle/) (6 plugins, US$39 once), which includes Binderwise Pro.

## Network use

- Importing never uses the network. Projects are read and converted on your device and never uploaded. A zip or folder picked from your device is read once and is not copied into your vault.
- Pro license (only after you enter a key and press **Activate**): the key, the FormChime Polar organization ID, an activation ID and a device label such as `Obsidian – macOS – a1b2` are sent to Polar (`api.polar.sh`) to activate and validate the key, then at most once a day. **Remove** sends the key and activation ID to Polar to free the device slot. A key is accepted only if Polar reports the Binderwise Pro license benefit (`benefit_id` check), so keys for other FormChime products do not unlock Pro. Pro keeps working offline for 7 days after the last successful check.
- Opening the settings tab without an active key calls `https://formchime.com/api/region` to decide whether to show Buy Pro (it is not sold in Japan). The server sees only your IP address and stores nothing.
- No telemetry, analytics or ads. Project contents, note contents, file names and vault names are never sent anywhere.
- The license key is kept in Obsidian Keychain (Obsidian 1.11.4+), otherwise in this plugin's `data.json`.

## Accounts

No account is needed to use the plugin. Buying Pro happens on Polar's checkout page (Polar is the merchant of record), which asks for an email address for the receipt and license key.

## More from FormChime

The settings tab has a **More from FormChime** section with plain links to our other plugins (Importwise, Docxwise, Passagewise, Streakwise and Sheetwise) and the Obsidian Pro Bundle (6 plugins, US$39 once), which includes Binderwise Pro. It is static text inside the plugin's own settings: nothing is loaded from the internet and nothing is tracked.

## Privacy

- License key: kept in Obsidian's Keychain (Obsidian 1.11.4 or later), otherwise in this plugin's `data.json`.
- Settings: kept in this plugin's `data.json` in your vault's `.obsidian` folder.
- Imported notes, images and files are ordinary files in your vault.

## Known limits

- Tested in Obsidian 1.15.1 on Linux desktop with zip backups of real Scrivener 3 (Mac 3.4, Windows 3.1) and Scrivener 2 projects from public sample repositories, plus automated tests. Not yet checked on a phone, on macOS or on Windows.
- Scrivener 3 linked comments (`content.comments`) and snapshots were tested with files built to the expected layout, not yet with a real project that has them.
- Choosing a `.scriv` folder with the folder picker has not been tested in the desktop app yet.
- Very large projects with many images can take a while on a phone.

## Support

Email support@formchime.com.

## Development

```sh
npm install
npm run build   # type check + bundle main.js
npm run lint
npm test        # RTF conversion, project planning, license rules, plugin smoke test
```

The real-project tests use third-party sample projects kept outside this folder, and are skipped when those are missing.

## License

MIT. Copyright (c) 2026 Smallbench Labs. See [LICENSE](LICENSE).

Scrivener is a trademark of Literature & Latte Ltd. Binderwise is not affiliated with or endorsed by Literature & Latte.

## Other FormChime plugins

Step by step, with screenshots: [How to move a Scrivener project to Obsidian](https://formchime.com/scrivener-to-obsidian/).

Other plugins from FormChime, each with a free version:

- [Importwise](https://formchime.com/importwise/): imports Word `.docx` files (including Google Docs downloads) as clean Markdown notes. [Guide](https://formchime.com/import-word-to-obsidian/)
- [Docxwise](https://formchime.com/docxwise/): exports an Obsidian note, a folder or linked notes to a clean `.docx` file. [Guide](https://formchime.com/obsidian-to-word/)
- [Passagewise](https://formchime.com/passagewise/): imports Kindle, Kobo, KOReader and Moon+ Reader highlights into one note per book. [Guide](https://formchime.com/kobo-highlights-to-obsidian/)
- [Streakwise](https://formchime.com/streakwise/): turns the habits in your daily notes into a heatmap and streak tracker. [Guide](https://formchime.com/obsidian-writing-streak/)
- [Sheetwise](https://formchime.com/sheetwise/): imports an Excel or CSV file as a Markdown table and exports a Markdown table to `.xlsx`. [Guide](https://formchime.com/excel-to-obsidian/)
- [Mapwise](https://formchime.com/mapwise/): shows a note as a mind map built from its headings and lists. [Guide](https://formchime.com/obsidian-mind-map/)

Or choose the [Obsidian Pro Bundle](https://formchime.com/obsidian-bundle/) (6 plugins, US$39 once), which includes Binderwise Pro. Bought separately, the six Pro licenses are US$76.

See how all seven plugins fit together in order (01–07): [FormChime Obsidian Workflow](https://formchime.com/obsidian-workflow/).
