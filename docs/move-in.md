# Move in from Workable

Bring your Workable history. Preview the full export first; nothing is written
until you commit that exact preview.

## Get the export

Ask Workable support for the **full data export** ZIP. The candidate CSV report
is not enough: it leaves out resumes and files.

## Preview, then commit

Open **Move in**, choose the **Workable export ZIP** and press **Preview
package**. The preview writes nothing. It shows how many records it read, how
many it will import and how many it set aside, with the reason for each row set
aside, resumes named but missing, files that match no candidate and what is not
carried over.

Press **Commit this exact preview** to import exactly what you saw. Committing
the same package again creates nothing new. A batch that stops part way can be
resumed from **Import batches**.

## What comes across

| Workable | Lodge |
|---|---|
| Jobs | Vacancies marked imported, kept as history |
| Candidates | Candidates, one application per job, with the source stage |
| Files | Documents with their original bytes |
| Comments, ratings, events, messages | Imported history on the application |
| Members | Names and roles only, with no access to Lodge |

Imported records never grant access, send anything or reopen a job.

## Move open applications into a live job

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

## Move in from Lever

In Lever, open **Visual Insights**, then **Exports → Opportunities**. On
the report tile, choose **Download data → CSV**, select **All results**
and **Unformatted** under **Advanced data options**, and download the file.
For posting descriptions and jobs with no opportunities, also download
**Job Postings** the same way and put both unedited CSVs from the same Lever
environment in one ZIP. [Lever's export guide](https://help.lever.co/s/article/Visual-Insights-Exports)

In Lodge, sign in as owner, open **Move in**, select **Lever**, and upload the
Opportunities CSV or the ZIP. Choose **Preview package**, review the counts
and set-aside rows, and expand the CSV coverage section to review populated
columns without a Lodge mapping. Choose **Commit this exact preview**.
Repeating the same upload reuses the batch. Use **Import batches** to resume
or undo it. The owner who ran the import can download the original CSVs from
**Details** to reconcile mapped records with the source.

Lodge imports private hiring history, including contacts, postings, archived
outcomes and recorded stage changes. These reports cannot establish source
access grants. Lodge uses one email and phone per contact and preserves
alternate values, general opportunity details, and unmapped columns in the
retained CSVs. General opportunities contribute their contacts without adding a
job application. Retention uses the latest available mapped source date.
Contacts with no date are due for review. Original CSVs contain personal data
and stay in batch custody. Lodge currently refuses per-candidate deletion of
imported records. Resumes, notes, interviews, feedback, offers, messages and
live cutover need a separate migration.

## Undo

**Undo unchanged records** removes what the batch imported, except records a
person has since changed or that another record relies on. The batch details
say which were kept and why.

Packages up to 20 MB are accepted, with files up to 1 MB each.
