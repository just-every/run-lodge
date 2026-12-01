# Juniper Legal

Juniper Legal is a fictional 25-lawyer employment law firm in Toronto. It
typically hires one lawyer at a time. A practice lead runs the process and
partners reserve two days to write independent interview scorecards around
client commitments.

[profile.json](profile.json) holds the example values. Lodge uses them when a
person saves the following settings. The example is ready to run against a new,
local installation with fictional records.

1. Follow [the local setup](../../RUN-LOCALLY.md#run-an-existing-checkout).
   Open the owner link from `rer dev`, confirm the first-run details and finish
   setup. In **People → Business**, copy the `business` values. Save Toronto's
   time zone, CAD pay, and a 48-hour scorecard deadline. The privacy notice
   uses a reserved example address.
2. Under **People → Employer careers site → Careers branding**, copy the
   `careersBrand` values. The deep green is `#245743`. Open `/jobs` signed out
   to see the firm name and introduction.
3. Under **People → Departments and offices**, create the **Workplace
   Investigations** department and the **Toronto, ON** office. In **Vacancies →
   New vacancy**, select them under **Managed department** and **Office**, then
   enter the **Employment Law Associate** vacancy from the profile. Pay
   fields take dollar amounts in the form, so enter CAD 125,000–150,000 a year
   as `125000` and `150000`. The profile stores amounts in cents for the API.
   Pick the local owner as manager for this example.
4. Open the vacancy. Save the rubric as
   `Investigation judgment: Explains how to test competing accounts and document the reasoning behind findings.`
   Save the interview plan as
   `Partner case discussion | Interview | 45 | Investigation judgment`.
   Request approval from the local owner. In **Approvals**, approve the exact
   terms with a reason, then return to the vacancy and publish.
5. Check the Vacancies list, search for **Workplace Investigations** in the
   workspace and filter by it on `/jobs`. On the vacancy use **Export this
   vacancy’s whole history (JSON)** and find the department's ID and name in
   `vacancy`. Open the job and submit a fictional application. Book an interview
   from its plan and open **Overview → Interviewer activity** to verify that
   feedback is due 48 hours after the interview ends.

From the repository root, after installing dependencies with the pinned
toolchain, run the example against a fresh Worker and D1 database:

```sh
node --test examples/juniper-legal/journey.test.mjs
```

The test applies the profile through Lodge's native HTTP commands. It checks
the public pages, embed and job board, the vacancy list, category search and
export, the scorecard due time, and an archive restore into a separate database. See
[Adapt Lodge for a business](../../ADAPTING.md) for the extension points.
