# Roister · Lead List Qualification

A campaign workspace for turning a leads CSV and an Ideal Customer Profile PDF into a qualified list. The React interface follows the assignment wireframe, with campaign creation, progress reporting, editable prompts, source details and a paginated leads table.

## Run locally

Use Node.js 22.18 or later. On Windows, install Python and run `python -m pip install pypdf`. On Linux, install Poppler (`sudo apt-get install poppler-utils`). On macOS, use `brew install poppler`.

From the project directory:

```powershell
npm install
Copy-Item .env.example .env
```

On macOS or Linux, use `cp .env.example .env`. In `.env`, set `LLM_API_KEY`, `LLM_MODEL`, and your Neon pooled `DATABASE_URL` including its SSL parameters. Use `LLM_BASE_URL` for a compatible chat-completions endpoint that supports JSON object output. The backend creates its tables on first start. Local development can also use SQLite by leaving `DATABASE_URL` empty.

```sh
npm run build
npm start
```

Open [the local app](http://localhost:3000). The model key stays on the server. Campaigns belong to the current browser session, identified with a persistent cookie. Use the same browser to reopen campaigns.

## Use the app

1. Select **Create campaign** and upload the sample leads CSV and text-based ICP PDF.
2. Review preprocessing counts. The app records malformed CSV rows and drops blank, malformed and duplicate emails in that order. It retains the first valid occurrence of each normalized email.
3. Open **Prompts**, review both generated rubrics, and choose **Save prompts and run**. The company rubric uses the selected segment in the uploaded ICP. The title rubric includes the target decision-makers.
4. Follow **Overview** for counts. Company fit runs first. Only passing companies advance to title fit. Both fit checks use the saved prompts.
5. The final checks remove personal addresses (except exact company-domain matches) and domain mismatches. Domain comparisons use the Public Suffix List to handle subdomains and different TLDs. The app cleans first names, company suffixes, aliases and taglines.
6. Open **Leads** to filter results and inspect drop reasons. **Export CSV** downloads the qualified rows in their original column order with cleaned values. **Files** displays the uploaded filenames and extracted ICP text.

Sample materials: [Leads CSV](https://drive.google.com/file/d/12aKuihHGMnJW21Tq_ahVDz6p_JX5qZXq/view), [ICP PDF](https://drive.google.com/file/d/1RtsTcoR5cbp6tIVpVKRzIYxmIKxheJnu/view), and [UI wireframe](https://drive.google.com/file/d/1n3Q10ZBkOh6RmtdEQMuxoEfUN5-gS0fP/view).

## Architecture and large datasets

| Component | Implementation |
| --- | --- |
| UI | React and TypeScript in `ui/`, bundled by esbuild. The Node process serves the built assets. |
| HTTP API | `server/index.ts` handles uploads, owner-scoped campaigns, progress, paginated results and exports. |
| Storage | `server/db.ts` creates the schema in PostgreSQL on Neon and uses parameterized SQL. The campaign holds its prompts, profile and processing lease. Indexed lead rows hold their original fields or cleaned final values, outcome and reason. |
| Qualification | `server/rules.ts` implements CSV parsing and deterministic checks. `server/model.ts` extracts PDF text, generates prompts and validates the model's batch decisions. |
| Worker | `server/worker.ts` claims work from the database. Each committed batch advances lead states. A failed model response leaves the affected batch pending for retry. |

Uploads are bounded to 48 MB per CSV and 5 MB per PDF. The server buffers one upload per request, processes CSV records and inserts rows in groups of 200. It hashes company evidence so contacts with identical company facts share one assessment. The worker sends up to 12 distinct companies or 24 titles per model request. Post-fit cleaning updates up to 250 rows per transaction. The UI pages through 30 results at a time. CSV export reads 500 qualified leads per database query.

The worker runs in the web service and keeps processing after a browser closes. **Pause** invalidates the current lease, and **Resume** picks up pending rows. After a process crash, another worker can reclaim the last incomplete batch when its four-minute lease expires. A retried model request can incur another API charge. Updates only commit with a current lease. Provider rate limits and server errors receive bounded retries. A persistent failure is shown on the campaign with a retry action.

## Deployment and submission

1. Push this source tree to a **public GitHub repository**. Keep `.env`, local databases, customer CSVs and uploaded PDFs out of Git.
2. Provision Neon PostgreSQL and obtain an API key for your chosen model.
3. Deploy the included Dockerfile to a host that supports a long-running web process. For Render, create a web service from the repository using the Docker runtime and set the health check to `/health`. Choose a service configuration that stays available throughout evaluation. The Docker image installs Poppler, builds the UI and starts the Node API and worker.
4. Set `DATABASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, and optionally `LLM_BASE_URL` as host environment variables. Production requires PostgreSQL. Serve over HTTPS so the secure workspace cookie is available.
5. Open the hosted URL in a fresh browser, upload the supplied CSV and PDF, review the prompts and run qualification. Verify the completed campaign counts and download the CSV. Submit the **public web app URL** and **public GitHub repository URL** in the assignment form.

## Verification

```sh
npm run build
npm test
```

Tests cover the supplied name and email examples, CSV error recovery, and an HTTP workflow with a real generated PDF, 3,009 synthetic leads, edited prompts, model failure, pause, process restart, resume, final export, pagination and campaign isolation. The workflow uses a deterministic model double and a temporary SQLite database by default. Set `TEST_DATABASE_URL` to a disposable PostgreSQL database to exercise the PostgreSQL adapter. The included GitHub Actions workflow runs the test suite with PostgreSQL.

