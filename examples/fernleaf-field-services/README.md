# Fernleaf Field Services

Fernleaf is a fictional 40-person landscaping and grounds-maintenance company
in Portland. Its three crews handle residential maintenance, commercial
grounds and landscape installations. Use [profile.json](profile.json) for
the sample inputs below.

## Apply the example in Lodge

1. [Start Lodge locally](../../RUN-LOCALLY.md) and open the workspace as owner.
   Under **People → Business**, enter the business details from the profile.
   Set **Scorecards fall due** to **12** hours so crew leads have an overnight
   deadline before they return to the yard for the next day's dispatch.
2. Under **People → Employer careers site → Careers branding**, enter the
   employer introduction and the three colors from the profile. Save and
   check the Fernleaf name, introduction and green buttons on `/jobs`.
3. Create the **Landscape Crew Technician** vacancy on site in Portland, with
   two full-time openings, **$23–$28 per hour**, the example description
   and the owner as hiring manager. Keep the initial stages. Add the rubric
   line `Site safety: Explains safe equipment checks and how to work around
   visitors at an active site.` and an interview plan with the line
   `Crew lead interview | Interview | 30 | Site safety`.
4. While the vacancy is a draft, open **Custom hiring fields → Add a typed
   field**. Add **Preferred crew** as an **Application** field of type
   **Choice**. Enter the three crew names from the profile on separate lines.
   Leave it unrestricted and optional, since a preference can differ by job
   and the hiring team considers applicants who have no crew preference.
5. Under **Team view settings → Add a team view**, name it **Landscape Install
   applicants**. Choose the **Preferred crew** field and **Landscape Install**
   as the exact value. Leave the other filters empty.
6. Request approval, record the owner's decision under **Approvals** and
   publish. Open the application page in a private browser window and submit
   a fictional applicant with **Landscape Install** selected.
7. Open the job's pipeline and choose **Landscape Install applicants** in
   **Saved team view results**. Open the matching application and see the
   choice under **Profile fields**. Search for **Landscape Install** in the
   workspace. Download **Export this vacancy’s whole history (JSON)** from
   the vacancy and inspect the application value under `customValues`.
8. [Schedule the crew lead interview](../../docs/interviews-and-scorecards.md)
   with the owner on the panel. Open **Overview → Interviewer activity**
   to check the configured interval. Panellists see the due time under
   **Your work** after the interview starts. On a day when the clocks stay
   the same, a 30-minute interview at 3 p.m. makes the scorecard due at
   3:30 a.m. the next day in Portland.

See [Adapt Lodge for your business](../../docs/adapting-lodge.md) for the
generic workflow and export fields.

## Reproduce the check

From the repo root, with Lodge's pinned tools and dependencies installed, run:

```sh
pnpm exec node --test examples/fernleaf-field-services/example.test.mjs
```

The check uses a disposable local Worker and D1 database. It exercises the
same owner commands and public application form used by the workspace.
