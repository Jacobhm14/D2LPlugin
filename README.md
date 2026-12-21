# D2L Study & Planner

A personal Chrome/Edge extension that adds a side panel to D2L Brightspace (set up for Kennesaw State, `kennesaw.view.usg.edu`). It uses Claude to:

- **Study:** pick lectures, slides, readings or notes from any course and get a summary, key terms, flashcards, a multiple-choice quiz and written questions that Claude grades. Missed quiz questions go to a **Review** tab for later.
- **Plan:** read each course's syllabus plus D2L due dates and calendar events, then build a weekly study plan around your hours and commitments. Export it as an `.ics` file for Outlook.

Everything runs in your browser. It reads D2L using your existing login, so you don't need an API key from your school. Claude is called with your own Anthropic API key, which is stored only in the extension's local storage.

## Install (developer mode)

1. Install Node.js 20 or newer, then:
   ```bash
   npm install
   npm run build
   ```
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, and choose the `dist` folder.
3. Pin the extension, open D2L and sign in, then click the extension icon to open the side panel.
4. In **Settings**, paste an API key from [console.anthropic.com](https://console.anthropic.com/settings/keys) and click **Test key**.

After pulling changes, run `npm run build` again and click the reload icon on the extension card.

## Using it

- **Study tab:** choose a course, expand modules and tick the files you want. If you're viewing a topic in D2L, it's preselected. Set how many cards and questions you want, then **Generate study set**. Sets are saved, so reopening one costs nothing.
- **Planner tab:** choose the week, check which syllabus file each course should use (it guesses from titles like "Syllabus" or "Schedule"), and click **Build weekly plan**. Each syllabus is read once and remembered. Remove any block you don't want, then **Download .ics for Outlook**:
  - Outlook desktop: open the downloaded file.
  - Outlook on the web: Calendar → Add calendar → Upload from file.
- **Settings:** model choice (Opus 5.5 by default; Sonnet 5.5 and Haiku 5.5 are cheaper), planner hours and commitments, and an estimated cost counter.

## Supported files

PDF (sent to Claude as-is, so diagrams and scanned pages work), Word (.docx), PowerPoint (.pptx, including speaker notes), HTML pages, plain text and images. Links to outside sites (YouTube, publisher sites) aren't read yet.

## Development

```bash
npm run dev        # rebuilds dist/ on change and reloads the extension
npm run typecheck
npm test
```

Load `dist` once with **Load unpacked**, keep **Developer mode** on (Chrome disables the extension on reload otherwise), then leave `npm run dev` running. While the side panel is open:

- UI and library changes refresh the panel in place.
- `manifest.json` and `background.ts` changes reload the whole extension, which closes the panel. Click the extension icon to reopen it.

Refreshing waits for running Claude requests to finish, but clears unsaved input. If the panel is closed, it catches up the next time you open it. Run `npm run build` for a normal build without auto-reload.

Code layout:

| Path | What it does |
| --- | --- |
| `src/lib/d2l.ts` | Brightspace API client (courses, content, files, due items, calendar) using the browser session |
| `src/lib/extract.ts` | Converts D2L files into Claude content blocks |
| `src/lib/claude.ts` | Claude calls with structured outputs: study sets, grading, syllabus digests, weekly plans |
| `src/lib/ics.ts` | Outlook/iCalendar export |
| `src/ui/*` | Side panel UI (Preact) |

## Notes

- Use it in line with your courses' AI policies. It's built for studying your own materials, not for graded quizzes or assignments.
- Costs depend on how much content you send. A 30-page lecture PDF turned into a study set is roughly 20 to 40 cents on Opus 5.5 and about half that on Sonnet 5.5. The Settings tab shows a running estimate.
