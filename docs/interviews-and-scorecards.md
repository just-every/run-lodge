# Interviews and scorecards

Plan interviews from the vacancy's plan, agree a time, and let each interviewer
score on their own.

## Plan an interview

On an open application, choose **Plan an interview**. Pick the **Interview**
from the vacancy's plan, list the **Interviewers (emails, comma separated)**,
offer up to three proposed times and a location or video link, then press
**Propose interview**.

Each interviewer ticks the **Times I can attend** and presses **Save my
availability**. The candidate answers through a private availability link,
which you include in an approved message. When a time suits everyone, choose
the **Confirmed time** and press **Schedule**.

**Download calendar invitation (.ics)** gives a standard calendar file to add to
any calendar. Lodge sends no invitations itself.

## Let the candidate book

In the application’s **Interviews** tab, tick the option to share the interview’s
title, location and panel-approved times, then press **Save candidate booking**.
Every panel member must record availability first. The candidate signs in at
`/candidate`, opens **Your application**, and chooses the interview. They can
**Book interview** or **Reschedule interview** using the offered future times.
Lodge refuses stale pages, closed applications and overlapping local panel or
candidate appointments. Changing the time updates the same interview and keeps
its history. Turning booking off stops further candidate bookings.

These are times recorded in Lodge. Connected-calendar availability and delivered
calendar invitations are separate capabilities.

## Read a revised itinerary

In **Candidate itinerary settings**, review the times in the business time
zone. Keep a canceled session checked if it should appear in the itinerary
and calendar copy. After a change, review the revised schedule and labels
again. Existing itineraries keep their reviewed wording until that review.

In **Your interview itinerary**, enter a time zone such as `America/New_York`
or `America/Los_Angeles` and choose **Show times**. Read **Sessions to attend**
first. A moved session shows its new time and, when recorded, its previous
start in the same zone. Canceled sessions are listed separately and do not
count toward attendance.

If an older tab is open, reload the itinerary. Compare the **Itinerary
revision** and current times in both zones. If the revision changes between
views, start again with the newer one. Older copies can lack a revision
label. Use the current itinerary and compare the dates, times and rooms
directly. A draft alternative does not change the itinerary.

**Download calendar** saves a local copy. Each session keeps its calendar ID
when moved or canceled. The file records the itinerary revision, stores the
times in UTC and shows the selected local times in the event descriptions.
Downloading the same revision in the same zone gives the same file. Compare
earlier entries yourself. The download sends no notices and does not update
an existing calendar.

## Write a scorecard

Each interviewer rates every criterion of the application's rubric from 1 to 4
(or leaves it blank if they did not assess it), writes the evidence for each
rating, gives a **Recommendation** and presses **Save scorecard**. Ticking
**Submit (you cannot change it afterwards)** makes it final.

**Your private interview notes** are visible only to you.

## Release feedback

Each scorecard stays private to its author until the manager releases
feedback. Until then nobody else, the manager included, can read it. Press
**Release feedback to the panel** once everyone has submitted; releasing earlier
needs a reason.

The **Overview** shows who has not yet submitted under **Coordination**.

## Debrief brief

After release, your coding agent (or you) can prepare a debrief brief through
the `debrief` command (the repository's `API.md` describes it). It lists, per
criterion, where the interviewers agree or disagree, criteria nobody assessed and questions to
resolve, each statement quoting the interviewers' own released words. Lodge
refuses a statement it cannot match to a quote, a missed disagreement or gap,
and any combined score, recommendation or protected-trait reference. It shows
under **Scorecards** for the people who run the job; edit it, then keep or
discard it. It never moves the candidate.

## Draft interview days

Under Settings, choose the job in Interviewer pools. Record each member's employer-declared qualifications, time zone, working weekdays and hours, daily session cap, required break and explicitly recorded availability. Give the source of each declaration. Declare room availability and busy times there too. Saving preserves the earlier pool version.

On an active application's Interviews tab, open Build draft alternatives. Record the candidate's time zone, availability and break, then choose up to three interview-plan sessions. Supply proposed starts in the candidate's zone, required qualifications, required panel size, required people, optional people and a declared room. Excluding an unavailable panellist lets you explore substitutes; revise a required-person choice if it names that person.

Lodge checks these declarations and existing native bookings, shows up to five feasible alternatives, and explains conflicts or omitted optional attendance. Each participant's displayed time uses their declared zone, including daylight saving. If the search limit is reached, unlisted combinations remain unknown.

Reviewing an alternative records a human's review of that exact draft. Changes to members, assignments or configuration make it stale and require a new draft. Review grants no interviewer access, changes no independent scorecard assignment, and applies no substitute or production schedule. Restored draft reviews require fresh planning.

Provider and resource availability remain unverified. These drafts make no provider calls, reservations, candidate commitments or notices. Connected calendar checks and real event updates require the separate authorized calendar integration.

## Compare room times in a draft

In **Settings → Interviewer pools**, both **Room availability** and **Room
busy times** use the business time zone. Enter one pair per line, for example
`2027-03-15T09:00, 2027-03-15T12:00`. In **Interviews → Build draft
alternatives**, proposed starts use the **Candidate time zone**.

Read the pool version, time zone and **Candidate break** on the draft you
are checking. Each alternative shows the duration and both ends of the
session. For a declared room, a second line shows business time when the
zones differ. Check the date and zone at each end.

On March 14, 2027,
1:30 a.m. EST to 3:00 a.m. EDT in New York lasts **30 minutes**. In Los
Angeles that same session runs from 10:30 to 11:00 p.m. PST on March 13.
The entry fields cannot distinguish two occurrences of a repeated hour.
Choose an unambiguous time if the distinction matters.

When **Constraint explanations** appears, open it to check the proposed
starts against that draft's room declarations. Reasons can come from
different combinations.

- The whole session must fit. Adjacent availability windows can cover it
  together, but even a one-minute hole breaks that coverage.
- A session can end exactly when a busy period begins or start when it
  ends. Any overlap rules out that room for the session.
- Count elapsed minutes between sessions, even when switching rooms. If one
  ends at 10:15 and the break is 15 minutes, a 30-minute session can run
  from 10:30 to 11:00 before an 11:00 busy period. Starting at 10:29
  leaves too little break. Starting at 10:31 runs into the busy period.

To compare a longer break, keep the same proposed starts and change only
**Candidate break** for the next draft. The earlier draft keeps its own
break. Return to it by checking the pool version, break and times. If room
hours change, refresh and plan again against the new declaration. An old
alternative is no guarantee that the room is still free. If you have an
itinerary open, [check its revision and current times](interviews-and-scorecards.md#read-a-revised-itinerary)
separately.

Next: [Offers and the hire](offers.md).
