# Moving in to Lodge

## Greenhouse Harvest V3 snapshot

In the owner's **Move in** page, choose **Greenhouse** and upload a ZIP you
assemble from an authorized Harvest V3 snapshot. Combine the response pages
for each endpoint into a single JSON array. Put these files at the ZIP root.

| File | Records |
|---|---|
| `jobs.json` | Jobs from `/v3/jobs`, including names, confidentiality and source status |
| `candidates.json` | Profiles from `/v3/candidates`, including contact details and privacy flags |
| `applications.json` | Applications from `/v3/applications`, joined by candidate and job ID, with source stage and disposition |
| `attachments.json` | Attachment rows from `/v3/attachments`. Only resumes are imported. |
| `scorecards.json` | Scorecards from `/v3/scorecards`, joined by application ID |
| `job_interview_stages.json` | Stage definitions from `/v3/job_interview_stages`, scoped to each job |
| `application_stages.json` | Stage history from `/v3/application_stages`, used with the definitions to recover the last known stage for closed applications |

The first three files are required. Include an empty array for an area
you exported and found empty. Download the resumes while you have access
and put each file at `resumes/<attachment ID>/<filename>`, using the exact
`id` and `filename` from its attachment row. You can omit the temporary
`url` values after downloading. Lodge reads the ZIP locally and matches
files by attachment ID and name. A resume with an application ID stays on
that application. If the attachment supplies a candidate ID, it must match the application’s candidate. A resume with only a
candidate ID stays on the candidate profile. The journal retains unchanged originals
for supported files. When Lodge removes credentials or temporary attachment
download links from a JSON file, the journal records its hash and marks the
original bytes unavailable. Resume downloads always use the file bytes from
the ZIP.

The preview shows per-area counts, rejected rows, missing resumes,
unmatched files and unsupported areas. It lists fields that stay in the
journal, such as candidate tags and custom fields when supplied. The journal
also keeps additional contact values, their types and the complete stage
sequence when supplied. Lodge uses the first contact value of each kind on
the candidate profile and shows the last known stage on a closed application.
Commit the reviewed fingerprint.
You can find the history under **Vacancies**, **Candidates** and **Applications**.
The owner can open an imported application to read its scorecards and
download its resumes. Because the snapshot cannot recreate Greenhouse
feedback permissions, only the owner can read its imported scorecards.
The application history preserves the source status, but all jobs and
applications stay inert. Recruiter and interviewer IDs are attribution only.
Lodge applies the business's retention period from the candidate's last
source activity or creation date. The preview flags undated candidates, and
they appear in the retention queue after import. Replaying the same ZIP
returns its existing batch and preserves the original retention decisions and
any later edits.

The API uses the same `/api/lodge/import/preview` and `/api/lodge/import/commit`
routes as Workable. Send `source: "greenhouse"`, `filename` and `base64`,
plus the preview's `fingerprint` on commit. Use the returned batch ID for
status, resume or undo. The limits and journal behavior below apply to both
sources.

Prospect applications, openings, separate tag and custom field definitions,
notes, interviews, offers, email history and active cutover are outside this
offline slice. The package shape follows the Harvest V3 reference and is
covered by a synthetic end-to-end fixture. Authorized source comparison is
still required for the full MIG-001 acceptance journey.
[Greenhouse Harvest V3 reference](https://harvestdocs.greenhouse.io/)

## Workable full export

The first move-in kit reads Workable's **full data export**: the ZIP Workable
support provides on request. The candidate CSV report is not enough: it leaves
out resumes and files. Ask for the export once your jobs are archived, and ask
for signed offers to be included if you need them (they are optional in the export).

## What the kit reads

One CSV per area (jobs, candidates, members, comments, ratings, events, inbound
and outbound messages) and the resume folders: one folder per job id, one
sub-folder per candidate. The shapes follow Workable's own documentation;
[fixtures/workable-full-export](fixtures/workable-full-export) is a synthetic
package in that shape. **No real Workable export has been checked yet**: file
names, candidate folder names, quoting and dates of a real export may differ,
and the kit stays "documented shape" until an owner-authorised export completes
a full move-in and export-back comparison.

| Workable | Lodge |
|---|---|
| Job | Vacancy marked imported (history; it cannot be reopened). Salary columns are kept as source values; no pay range or period is invented. |
| Candidate row | Candidate (once per Workable candidate id) and one application per job, with the source stage, disqualification and cover letter. |
| Files in the candidate's folder | Documents with their original bytes; the file named in `download` is the resume. |
| Comments, ratings, events, messages | Imported history on the application. Messages were not sent or received by Lodge. |
| Members | Kept as source names and roles only. They get no Lodge access. |
| "Talent Pool" | Kept as a fact. It is **not** permission to contact; ask the person. |
| Email, e-signature, interview and video templates; Read Me | Listed as not carried over. |

## Preview, commit, undo

Preview writes nothing. It shows counts per area; rows set aside and why
(short or malformed rows, unreadable emails, references to people or jobs not in
the package); files that match no candidate; resumes named but missing; and
areas not carried over. Commit runs only the exact previewed package and
mapping (its fingerprint), in batches through Base import-kit's D1 journal,
which keeps every original file unchanged. Committing the same package again
returns the same batch and creates nothing. A batch that stops part way can be
resumed from the Move in page.

Undo removes imported records nobody changed. A record a person edited, or one
that another record still relies on (for example a candidate you linked to a
new vacancy), is kept, and the batch details say which and why. Undo never
deletes silently.

## Limits in this release

Packages up to 20 MB (60 MB unpacked, 5,000 files); resumes up to 1 MB each;
ZIP64 and encrypted ZIPs are refused. Deleting an imported candidate for a
retention or erasure request is refused for now: their original files stay in
the import batch's custody, and Base import-kit cannot yet erase attachments.
Undo the batch (if nothing changed), or keep the candidate until phase 2 adds
per-person erasure of imported records.

After a whole-installation restore (`rer export` / `rer import`), import
batches and their retained originals stay bound to the archived operator
identity that started them. The owner signs in again by email to resume or undo
their batches.

## Greenhouse Recruiting CSVs

Use the CSV files from one completed Business Intelligence Connector S3
delivery. ZIP the files without editing their contents, then select
**Greenhouse** under **Move in** as the Lodge owner. Preview and commit the
package through the same import journal. The [Move in guide](docs/move-in.md)
lists the required and optional tables, field coverage and custody limits.
The kit has been checked against a
[synthetic export](fixtures/greenhouse-bic-s3) based on the published schema.
The CSV kit covers hiring history. Use the Harvest V3 ZIP format above for resume downloads and historical scorecards. [Greenhouse BIC schema](https://support.greenhouse.io/hc/en-us/articles/12373826600603-Business-Intelligence-Connector-schema)

Lever Visual Insights CSVs have their own [move-in instructions](docs/move-in.md#move-in-from-lever).
An Ashby kit is planned.
