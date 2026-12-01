# Adapt Lodge for a business

[Run the checkout locally](RUN-LOCALLY.md#run-an-existing-checkout) and finish
owner setup at `/setup`. Use fictional records in the local installation while
trying a new configuration. The [Juniper Legal example](examples/juniper-legal/README.md)
provides a runnable check and the exact settings for a Toronto employment law firm.

## Set employer identity and wording

In `/app`, open **People**. The owner saves the business name, time zone,
accommodation contact and applicant privacy notice under **Business**. The name
appears in the workspace and on the public roles page. Every notice edit creates
a new version, and each application records the version shown to the applicant.

Under **Employer careers site → Careers branding**, save the employer
introduction and three colors. An owner or hiring admin can save this setting.
The intro, colors and employer identity appear on `/jobs`, its job pages and
application receipts, and the equivalent embedded pages. Supply a PNG, JPEG or
WebP logo up to 256 KiB if you have one. Without a logo, the header shows the
employer name. Both text and primary colors need at least 4.5:1 contrast against
the background. The Lobby, sign-in and internal workspace retain Lodge's product
theme. For a fork with its own product identity, start with `rer-setup.json`,
`src/branding.json` and `public/rer-theme.css`. Those files serve a different
purpose from the employer settings.

## Choose a category or typed field

- For a role category such as a practice group, add a **Department** under
  **People → Departments and offices**. Select it under **Managed department**
  when you create a vacancy. Find the name in the Vacancies list, search for it
  from the workspace search bar, filter published roles by it on `/jobs`, and
  use **Export this vacancy’s whole history (JSON)** to see
  `vacancy.department` and `vacancy.departmentId`. A managed department can
  also be used for access grants. Grant job access separately if needed.
- For structured facts unique to a vacancy, candidate or application, open a
  **draft** vacancy and use **Custom hiring fields → Add a typed field**. Choose
  the record kind and a text, number, date, yes/no or choice type. Requisition
  values appear under **Requisition fields** on the vacancy. Candidate and
  application values appear under **Profile fields** on the application and in
  the vacancy's scoped workspace and history export. Workspace search matches
  permitted field values. Field definitions belong to the vacancy. Use a job
  template to reuse them, or the workflow sandbox to trial edits to a published
  job before unpublishing and applying the reviewed change. Read the
  [typed-field API](API.md) if you are automating a test.

## Set a working rule and publish a test vacancy

Under **People → Business**, the owner can change **Scorecards fall due (hours
after the interview ends)**. It starts at 24 elapsed hours. **Overview →
Interviewer activity** uses the setting for the due date and to classify
submitted and missing scorecards. The same deadline appears on each member’s
home dashboard. This count includes evenings and weekends.
Scheduled reminders have their own settings.

Choose **Vacancy pay currency** in the same form for ordinary postings. USD is
the default, and CAD is available for a Canadian installation. A single-location
vacancy can use one job-wide range. For multiple approved offices, fill a range
for each office in the configured currency. The selected currency governs
publication. To switch currencies, unpublish open vacancies, save the new
currency, then edit each pay range and obtain a fresh approval before publishing.
Review local posting, pay and privacy requirements before real intake. The
kickoff form and generated offer documents still require USD.

Finish [the vacancy, rubric, approval and publication steps](docs/first-vacancy.md).
Check `/jobs` in a signed-out browser and submit a fictional application. Check
the list, search and export as an authorized hiring team member. Run `rer check`
and `rer verify` in the checkout before committing source changes.
