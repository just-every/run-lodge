# Move in from Workable or Greenhouse

Bring your hiring history into Lodge. The owner previews the package and
commits the exact review.

## Prepare a Greenhouse snapshot

From an authorized Harvest V3 snapshot, combine the pages for each collection
into one JSON array. Put `jobs.json`, `candidates.json` and `applications.json`
at the ZIP root. Add `scorecards.json` and `attachments.json` when available.
Put each downloaded resume at `resumes/<attachment ID>/<filename>` using the
ID and filename from its attachment record. Add
`job_interview_stages.json` and `application_stages.json` to recover the
last known stage of closed applications.

On **Move in**, select **Greenhouse** and upload the snapshot ZIP. The preview
reports missing resumes, rows that need correction and fields kept only
in the import journal. A committed import
keeps jobs and applications as history. Resumes stay on their source
application or candidate profile, and only the owner can read the imported
scorecards. Lodge reads the ZIP offline.

## Get the Workable export

Ask Workable support for the **full data export** ZIP. The candidate CSV report
is not enough: it leaves out resumes and files.

## Preview, then commit

Open **Move in**, select the source, upload its ZIP and press **Preview
package**. The preview writes nothing. It shows how many records it read, how
many it will import and how many it set aside, with the reason for each row set
aside, resumes named but missing, files that match no candidate and what is not
carried over.

Press **Commit this exact preview** to import exactly what you saw. Committing
the same package again creates nothing new. A batch that stops part way can be
resumed from **Import batches**.

## What comes across from Workable

| Workable | Lodge |
|---|---|
| Jobs | Vacancies marked imported, kept as history |
| Candidates | Candidates, one application per job, with the source stage |
| Files | Documents with their original bytes |
| Comments, ratings, events, messages | Imported history on the application |
| Members | Names and roles only, with no access to Lodge |

Imported records never grant access, send anything or reopen a job.

## Move open Workable applications into a live job

Imported applications are history until you move them. On this screen the
owner prepares the live job first (stages, rubric, interview plan and terms),
then chooses the imported job and the live job, says which live stage each
source stage becomes, whether to adopt the source's approval of the job (only
if the source approved it) or ask for a fresh approval, whether the people may
be contacted, and optionally the old job address so old links keep working.
**Preview cutover** writes nothing; **Approve this cutover** moves exactly what
was previewed. Nobody is emailed. People moved in cannot be sent a message
until a contact basis is recorded. **Undo** removes live applications nobody
has touched since and keeps any that were moved, noted or scored.

## Undo

**Undo unchanged records** removes what the batch imported, except records a
person has since changed or that another record relies on. The batch details
say which were kept and why.

Packages up to 20 MB are accepted, with files up to 1 MB each.
