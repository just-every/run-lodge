# Adapt Lodge for your business

Sign in as the owner of a local checkout and complete the
[business setup](getting-started.md). You can configure public careers
branding, typed hiring fields and several hiring workflows in the workspace.
Use a draft vacancy and fictional applicants when trying your changes.

## Brand the public careers pages

1. In **People → Business**, set **Business name**, **Accommodation contact**
   and the **Applicant privacy notice**. The employer name appears on the
   careers and application pages.
2. In **People → Employer careers site → Careers branding**, set the
   **Employer introduction** and the primary, background and text colors as
   six-digit hex values. The primary and text colors each need 4.5:1 contrast
   against the background. An optional logo must be PNG, JPEG or WebP and at
   most 256 KiB. Save the branding and check `/jobs` and a published
   `/jobs/<slug>` page. Applicants can see the employer name without a logo.
   The installed `/jobs` works without a custom domain.
3. Set role-specific applicant wording in **Description applicants will read**
   on the vacancy. Set shared privacy wording on the business form so each
   application records the version it received.

`rer setup` has separate installation branding answers for the Base Lobby
and sign-in pages. Those answers write to `src/branding.json`. The public
careers content is controlled by the saved business and careers settings.

## Add and trace a typed field

1. Open a draft under **Vacancies**. In **Custom hiring fields → Add a typed
   field**, choose **Application** for a fact that can differ by job, such as a
   shift or crew preference. Choose **Candidate** for a fact about the person,
   or **Requisition** for a fact about the vacancy. Candidate and application
   fields appear on the published application form. Leave **Required before
   entering stages** empty for an optional answer. Mark a field restricted
   only if access should be limited to the owner and hiring admins.
2. In **Team view settings → Add a team view**, select the field and the exact
   value to list. Keep the query and tags empty for a field-only filter.
   Field definitions and team views belong to this job. Add them on each
   new draft that needs them. Job templates and clones currently carry stages,
   interview setup and screening rules, among other settings, but omit typed
   field definitions and team views.
3. [Approve and publish the vacancy](first-vacancy.md). Submit an application
   on its public page and select the example value. For a staff-added
   application, select the job to show its typed fields.
4. Open the job's pipeline under **Applications**. Choose the newly saved
   view under **Saved team view results**, then open a match and check
   **Profile fields**. The ordinary stage board above the view still shows
   the pipeline. Search for the saved value using the workspace search box
   to find the candidate.
5. From **Vacancies**, open the job and choose **Export this vacancy’s whole
   history (JSON)**. Match the definition in `vacancy.customSchema` to the
   namespaced ID in `applications[].customValues` for an application field,
   `candidates[].customValues` for a candidate field, or
   `vacancy.customValues` for a requisition field. Listings, search and
   export all use the signed-in person's permitted records.

The vacancy JSON is a history report. To move a Lodge installation, use
[`rer export` and `rer import`](backup-and-restore.md). The installation
archive carries the field definitions and values, saved team views, careers
branding and scorecard interval.

For [Workable move-in](move-in.md), set **Workable CSV column (optional)**
on each custom field you want to import. Use the exact header from the jobs
CSV for requisition fields and from the candidates CSV for candidate and
application fields. Select the vacancy as the typed field template before
previewing the package. Custom columns without a mapping are left out of
the hiring records, and imported fields use the imported vacancy's IDs.

Use **Workflow sandbox** to try changes to a published job's field schema
or views against isolated data. Review the preview and unpublish the job
before deploying that exact configuration.

## Set a hiring workflow

Set the business-wide **Scorecards fall due** interval in **People →
Business**. A scorecard for a held interview is due that many elapsed hours
after the interview ends. Check the result in **Your work** as a panellist
or in **Overview → Interviewer activity** as a hiring manager. Lodge
calculates due times with the current setting, so changing it also changes
the deadlines displayed for earlier interviews.

For a job-specific change, set stages, the rubric and the interview plan on
the draft. Use **Screening questions** and **Screening rules** to tag, assign
or route on a job-related answer. If you want the same setup for later jobs,
use **Clone or keep as a template → Save as template**. Each new job needs
its own approval.
