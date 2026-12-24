# D2L Study & Planner

A personal Chrome/Edge extension that adds a side panel to D2L Brightspace (set up for Kennesaw State, `kennesaw.view.usg.edu`). It uses Claude to:

- **Study:** pick lectures, slides, readings or notes from any course and get a summary, key terms, flashcards, a multiple-choice quiz and written questions that Claude grades. You set the difficulty and can regenerate the questions at any time. Add your textbook PDFs once, and every study set and tutoring session in that course draws on the matching chapters, with page references.
- **Tutor:** retry the quiz questions you missed, or choose **Master a topic** to work with a Socratic tutor that tracks your level in each part of the topic and uses those missed questions to judge it.
- **Plan:** read each course's syllabus plus D2L due dates and calendar events, then build a weekly study plan around your hours and commitments. Export it as an `.ics` file for Outlook.

It reads D2L using your existing login, so you don't need an API key from your school. Claude runs on your own Claude plan (Pro or Max) through [Claude Code](https://code.claude.com/docs/en/setup) on your computer, so you don't need an Anthropic API key either.

## Install (developer mode)

1. Install Node.js 20 or newer, then:
   ```bash
   npm install
   npm run build
   ```
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, click **Load unpacked**, and choose the `dist` folder.
3. Pin the extension, open D2L and sign in, then click the extension icon or press **Alt+S** to open the side panel. You can change the shortcut at `chrome://extensions/shortcuts`.
4. Connect your Claude plan (Windows only for now):
   1. [Install Claude Code](https://code.claude.com/docs/en/setup) if you don't have it.
   2. In the extension's **Settings** tab, copy the `npm run connect …` command and run it in this folder. It registers a small helper with Chrome and Edge for your Windows user.
   3. Click **Check connection**. If you aren't signed in yet, click **Sign in to Claude** and finish in the window that opens.

On other systems, or to pay per request instead, set **Use Claude with** to **An Anthropic API key** and paste a key from [console.anthropic.com](https://console.anthropic.com/settings/keys). It's stored only in the extension's local storage.

If you move this folder or the extension's ID changes, run the command from Settings again. If you use syncing, also add the new address it shows to your Google client (see [Sync between devices](#sync-between-devices)).

After pulling changes, run `npm run build` again and click the reload icon on the extension card.

## Using it

- **Study tab:** choose a course, expand modules and tick the files you want. The bar at the bottom shows what you've selected; click **Make study set** there. To change how many cards and questions you get, or their difficulty, open **Cards and questions**. Sets are kept under **Saved sets**, so reopening one costs nothing. Once you have sets from more than one course, you can show just one course's.
  - **The page you're on:** whatever is open in your browser shows above the course list. Click **Use these slides**, **Use this page** or **Use this video** to select it without finding it in the list. It works for D2L content topics, and for web pages and PDFs outside D2L (Chrome asks before the extension reads a new site). D2L quizzes and assignments are never offered.
  - **Lecture videos:** open the video in D2L or MediaSpace and click **Use this video**. Claude can't watch video, so it works from the captions, and the summary gives the time where each topic starts. KSU MediaSpace captions uploads automatically. If a video has no captions, use **Add a file** with a transcript or caption file (.vtt or .srt).
  - **Add a file:** use slides, notes or a transcript saved on your computer.
  - **Difficulty:** set the base difficulty of quiz and written questions (easy, medium, hard or mixed). Your last choice is remembered.
  - **Picking up where you left off:** a quiz keeps your place and your score, and written questions keep your answers and grades, even if you close the panel.
  - **Replace these questions:** in a set's Quiz or Written view, get new questions in place of the old ones, with a new difficulty or number if you like. This rereads the original course files, so they need to still be in the course. Pages, videos and files you added are kept with the set.
- **Tutor tab:** two parts.
  - **Missed questions:** quiz questions you got wrong, by course. Answer one correctly here and it's cleared. **Work on these with the tutor** sets up a tutoring session with the files they came from.
  - **Master a topic:** pick files, pages or videos the same way as in Study, optionally name a topic, and choose a target level. The tutor asks a few questions to find your level, starting with parts you missed in quizzes, then teaches by asking, and finishes with a mixed assessment. The skill map shows your level from 0 to 5 in each part. Missed quiz questions can lower your starting level in a part until you answer right without help. After that, levels only rise on repeated right answers, at least one without help. Sessions save after every turn, so you can close the panel and pick up later, and the list can be narrowed to one course. Each answer is one Claude request.
- **Planner tab:** choose the week, check which syllabus file each course should use (it guesses from titles like "Syllabus" or "Schedule"), and click **Build weekly plan**. Each syllabus is read once and remembered. Remove any block you don't want, then **Download for Outlook**:
  - Outlook desktop: open the downloaded file.
  - Outlook on the web: Calendar → Add calendar → Upload from file.
- **Settings → Memory:** your textbooks. Choose a course and click **Add textbook PDF**. From then on, study sets, new questions and tutoring sessions in that course use it without being asked:
  - **Which chapter:** the one named in a file's title, on its first slides or in its module ("Ch. 8", "Chapters 3-5"), or in your **Focus** or **Topic**. If none is named, or its content doesn't match what the file covers (say, because the course follows another edition), Claude gets the chapters whose text matches best.
  - **What's sent:** the best-matching pages first, then the rest of a named chapter, or the pages around the matches otherwise, up to about 30,000 tokens per study set or session. The rest of the book isn't sent. A set's "From" line shows the chapters used.
  - **Which PDFs work:** ones with selectable text; scans have to go through OCR first. Chapters come from the PDF's bookmarks or its "Chapter N" headings. A book without either is matched page by page. A PDF of a single chapter works too, best with a name like "ch08.pdf". If a PDF has no printed page numbers, citations say "PDF p. N".
- **Settings → General:** model choice (Opus 5.6 by default; Sonnet 5.6 and Haiku 5.5 are cheaper, and Opus 5.5 and Sonnet 5.5 are still available), planner hours and commitments, light or dark theme, and a usage counter. Changes save as you make them.

## Sync between devices

Sign in with the same Google account on each device, and your study sets, quiz progress and written answers, missed questions, tutoring sessions, plans, syllabus notes, added pages and files, and textbooks are the same on all of them. It's off until you turn it on. Everything goes through a hidden folder in your own Google Drive that only this extension can open; the extension can't see the rest of your Drive.

To turn it on, open **Settings → Memory → Sync between devices** and click **Sign in with Google**. That's all it takes when the extension comes from a store and has a Google client ID built in. Until then, there's some setup, because Google needs to know which app is asking.

Do this part once:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (any name), then turn on the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) for it.
2. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and click **Get started**. Enter a name and your email, and choose **External** as the audience.
3. Under **Branding**, fill in the app name, support email, homepage and privacy policy link, and list the links' domain under **Authorized domains**. This repository's page and its [PRIVACY.md](PRIVACY.md) work, with `github.com` as the domain. Leave the logo empty, since adding one means Google has to review the app. Then, under **Audience**, click **Publish app**. Otherwise Google only lets listed test users in, and signs them out every seven days. The extension only asks for its own Drive folder, so Google doesn't need to review it.
4. Under **Clients**, create a client of type **Web application** and keep its page open.
5. Put its client ID in `CLIENT_ID` in `src/lib/google.ts` and run `npm run build`. It ends in `.apps.googleusercontent.com`, and it isn't a secret; you don't need the client secret. Every copy built from then on has it. If you skip this step, Settings asks for the ID on each device instead.

Then on each device where the extension is loaded from a folder:

1. Open **Settings → Memory → Sync between devices**.
2. Copy the address shown there into the client's **Authorized redirect URIs** and save. Each device usually has its own address. Google can take a few minutes to start accepting a new one.
3. Click **Sign in with Google**.

If you publish the extension in a store, every copy from that store has the same address, so list it in the client once and skip these steps. It's `https://<extension ID>.chromiumapp.org/`, with the ID the store gives the extension.

Good to know:

- **When it syncs:** when you open the panel, a few seconds after each change, and every minute while the panel is open. What you changed just before closing the panel is sent within about a minute, as long as the browser stays open.
- **Same thing changed in two places:** the latest change to a study set, tutoring session or plan is the one that's kept, whole. A set's quiz progress and written answers count as one thing. Let one device finish syncing before you carry on with the same session on another.
- **Deleting:** what you delete on one device is deleted on the others too.
- **What doesn't sync:** settings, your API key, the usage counter, and answers you've typed to the tutor but not sent.
- **Signing in again:** as long as you're signed in to Google in that browser, you stay connected. If not, Settings asks you to sign in again.
- **Stopping:** **Stop syncing** leaves everything on the device and in Drive. To delete the copy in Drive, open Drive's settings, then **Manage apps**, find the app and choose **Delete hidden app data**.

## Supported files

PDF (sent to Claude as-is, so diagrams and scanned pages work), Word (.docx), PowerPoint (.pptx, including speaker notes), HTML pages, plain text, caption files (.vtt, .srt) and images. Videos and links to outside sites can be used while they're open in your browser. Google Docs and Slides, Office on the web and YouTube videos can't be read directly; download the file or transcript and add it.

## Development

```bash
npm run dev        # rebuilds dist/ on change and reloads the extension
npm run typecheck
npm test           # needs Node.js 24.5 or newer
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
| `src/lib/open-page.ts`, `src/lib/captions.ts` | Reads the page or video open in the browser, and turns captions into transcripts |
| `src/lib/claude.ts` | Claude calls with structured outputs: study sets, grading, syllabus digests, weekly plans |
| `src/lib/claude-code.ts` | Sends requests to Claude Code through the helper, so they use your Claude plan |
| `native/*` | The helper Chrome starts to run Claude Code, and its installer (`npm run connect`) |
| `src/lib/sources.ts` | Reads the chosen course files and matching textbook pages |
| `src/lib/regenerate.ts` | Replaces a set's quiz or written questions |
| `src/lib/progress.ts` | Remembers where you are in each quiz and your written answers |
| `src/lib/tutor.ts` | The Socratic tutor: prompts, and the rules that decide levels and phases |
| `src/lib/storage.ts` | Everything saved in the browser, and when each synced item last changed |
| `src/lib/sync.ts`, `src/lib/google.ts` | Syncs saved items through Google Drive, and the Google sign-in |
| `src/lib/textbooks.ts`, `src/lib/textbook-store.ts`, `src/lib/chapters.ts`, `src/lib/pdf.ts` | Textbook storage (IndexedDB), finding the matching chapters and pages, and PDF text extraction |
| `src/lib/ics.ts` | Outlook/iCalendar export |
| `src/ui/*` | Side panel UI (Preact) |
| `src/ui/parts.tsx`, `src/sidepanel/styles.css` | The shared buttons, lists, bars and colors every tab is built from |

## Notes

- What the extension stores and sends is described in the [privacy policy](PRIVACY.md).
- Use it in line with your courses' AI policies. It's built for studying your own materials, not for graded quizzes or assignments.
- On a Claude plan, requests count toward the same usage limits as Claude and Claude Code. The extension never sees your Claude login, and Claude Code runs with all its tools turned off.
- Using your plan this way is for running the extension yourself. Anthropic [doesn't allow](https://code.claude.com/docs/en/legal-and-compliance) developers to offer Claude.ai login in their own products or route requests through users' plans, so if you publish this for others, use API keys or get Anthropic's approval.
- With an API key, costs depend on how much content you send. A 30-page lecture PDF turned into a study set is roughly 20 to 40 cents on Opus 5.6 or 5.5 and about half that on Sonnet 5.6 or 5.5. The Settings tab shows a running estimate.
