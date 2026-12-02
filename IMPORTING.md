# Moving in

## Workable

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

Packages up to 20 MB (60 MB unpacked, 5,000 files); files up to 1 MB each;
ZIP64 and encrypted ZIPs are refused. Deleting an imported candidate for a
retention or erasure request is refused for now: their original files stay in
the import batch's custody, and Base import-kit cannot yet erase attachments.
Undo the batch (if nothing changed), or keep the candidate until phase 2 adds
per-person erasure of imported records.

After a whole-installation restore (`rer export` / `rer import`), import
batches and their retained originals come across, but each batch stays bound to
the operator who ran it and sign-in identities are not archived, so the restored
owner can read a batch but not resume or undo it. Undo before moving if you may
need to. A reviewed custody hand-over is phase 2.

## Greenhouse Harvest v3

Have an authorized operator save the JSON bodies returned by the Harvest v3
list endpoints. Follow the pagination links to the last page and concatenate
each endpoint’s response arrays without changing their records. The ZIP root
contains one file per endpoint, named after the endpoint, such as `jobs.json`,
`candidates.json` or `job_interview_stages.json`. Hyphenated filenames such as
`job-interview-stages.json` are also accepted. Include each endpoint once. Include `jobs.json`,
`candidates.json` and `applications.json` even when their arrays are empty.
The ZIP is Lodge’s packaging for the actual Harvest JSON responses. Lodge
reads the file offline and accepts neither Harvest credentials nor live URLs
as an import source.

Include `attachments.json` and put each previously downloaded file at
`attachments/<numeric attachment ID>` inside the ZIP. Preserve the bytes.
Harvest attachment, interview video and transcript download URLs are temporary
access links. Lodge discards them and
withholds exact copies of JSON artifacts that held access credentials.
Missing or mismatched files are reported under their Harvest IDs. A damaged ZIP
entry fails the checksum check. Records containing a numeric value Lodge would
round are set aside with their source row. A jobless prospect’s attachment
follows its candidate, with the source application ID preserved in the archive.

| Harvest data | Lodge |
|---|---|
| Jobs, candidates and job-linked applications | Searchable historical vacancies, candidates and applications. Source job and application states stay visible, including closed jobs, hires and rejections. Jobless prospects remain in the source archive. |
| Users, roles and job permissions | Historical identity and attribution. Source active and deactivated states are preserved. Existing Lodge accounts keep their current access. User records grant no Lodge sign-in or role. |
| Stages, dispositions, sources, tags, custom fields, openings, posts, approvals, scorecards, interview history, offers and notes including available email history | Original Harvest fields kept in the owner-only source archive. Where available, current stage, rejection reason, source, department and office also appear on historical Lodge records. Independent and private feedback stays in the owner archive. |
| Attachments | Original supplied bytes in the candidate’s documents, under restricted document access. |
| Unsupported endpoints, unresolved applications, duplicate IDs and unlinked files | Reported by endpoint, file, row and ID where present. Distinct IDs remain distinct even when email addresses match. Conflicting versions of one ID are all set aside. |

Lodge retains `can_email` as a source fact and takes the candidate review date
from last activity (or creation) plus the business’s configured retention
period. Import issues no invitations, sends no notifications and publishes no
jobs. Live Greenhouse application cutover and account provisioning require
separate support. Harvest may omit deleted records, records outside the
exporter’s permissions and history it does not expose. Compare saved page
counts with the source before import. The documented-shape fixture is
[Juniper Transit](fixtures/greenhouse-harvest-v3).

In **Move in**, choose **Greenhouse (Harvest v3)** and preview the ZIP. Scripts require the installation owner’s session. An agent member acting for
the owner cannot run this import under its own identity. Call the [owner import API](API.md#moving-in). Save the preview receipt,
including its per-endpoint counts, dispositions and field notices, then commit
its exact fingerprint. Resume by batch ID until the batch is completed before
treating the preview counts as carried. Review carried records in **Greenhouse
source records** or page through the owner archive API. The exact package
replay returns its original job and creates no records. A changed source row
with the same Harvest ID is a conflict for review. Undo uses the same
conflict-preserving journal as Workable. The 20 MB ZIP and 1 MB per document
limits apply, along with Base import-kit’s plan size limits.

- [Greenhouse Recruiting API overview](https://support.greenhouse.io/hc/en-us/articles/10568627186203-Greenhouse-API-overview)
- [Harvest v3 list endpoints and schemas](https://harvestdocs.greenhouse.io/reference/get_v3-jobs)
- [Harvest v3 attachment URL behavior](https://harvestdocs.greenhouse.io/reference/get_v3-attachments)
