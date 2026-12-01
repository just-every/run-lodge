# Move in

Bring your hiring history from Workable or Greenhouse. Lodge writes records only
when you commit a reviewed preview.

## Get the export

Ask Workable support for the **full data export** ZIP. The candidate CSV report
is not enough: it leaves out resumes and files.

## Preview, then commit

Open **Move in**, select **Workable**, choose the export ZIP and press **Preview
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

Imported Workable applications are history until you move them. On this screen the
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

Packages can be up to 20 MB zipped and 60 MB unpacked, with up to 5,000 files.
Workable document files can be up to 1 MB each.

## Move in from Greenhouse

Download the CSVs from one completed Greenhouse Recruiting **Business
Intelligence Connector** S3 export and ZIP them without editing the files.
Include `organizations.csv`, `jobs.csv`, `candidates.csv`, `applications.csv`
and `applications_jobs.csv`. Include `jobs_stages.csv`, `sources.csv`,
`rejection_reasons.csv`, `candidate_email_addresses.csv` and
`candidate_phone_numbers.csv` if available. The connector is available on Plus
and Pro. [Greenhouse S3 export instructions](https://support.greenhouse.io/hc/en-us/articles/4405507275547-Enable-Business-Intelligence-Connector)

As the Lodge owner, open **Move in**, select **Greenhouse**, upload the ZIP
and press **Preview package**. Review the counts, set-aside rows and omitted
files. Open **CSV row counts and fields without a Lodge mapping** to see what
each recognized table contributed and which columns have no Lodge field.
The preview lists whether each original CSV will be retained. Then press
**Commit this exact preview**. The same ZIP reuses its batch, which you can
resume or undo from **Import batches**.

Lodge keeps jobs, candidate profiles and applications as history, including
the current source stage, status, and private and confidential flags. Profiles
linked only to confidential jobs also stay private. Lodge uses the first valid
email address and phone number per candidate and reports how many additional
contact rows it skipped. Source timestamps are stored in UTC to millisecond
precision. Candidate retention starts from the last available source date.

Original CSVs for recognized tables are kept in import custody when their rows
are readable and their organization can be verified. A file with unreadable
rows is marked unavailable and its original bytes are discarded. Omitted files
are outside import custody. Keep the source export for reconciliation. Earlier
stage moves, openings, interviews, scorecards, offers and resume bytes are
outside this mapping, as is live Greenhouse cutover. Lodge currently refuses
individual erasure for imported candidates. Undo handles unchanged native
records and the import journal keeps its retained originals.
