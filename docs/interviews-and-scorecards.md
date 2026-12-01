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

## Write a scorecard

Each interviewer rates every criterion of the application's rubric from 1 to 4
(or leaves it blank if they did not assess it), writes the evidence for each
rating, gives a **Recommendation** and presses **Save scorecard**. Ticking
**Submit (you cannot change it afterwards)** makes it final.

**Your private interview notes** are visible only to you.

## Review a transcript

Open the scheduled interview's kit and find **Transcript review**. Each
interviewer saves their own recording decision. A hiring manager records the
candidate's decision and confirms employer policy. If the kit is already open,
select **Refresh transcript review** to see decisions saved by other people.
When everyone agrees, a panellist can paste a transcript they already have. Start each line with a
timestamp such as `00:42` or `01:02:15`, then a space and the passage. To fix
an error, edit the passage and save a correction.

Select a passage and a rubric criterion, add an observation if needed, and
save a cited private note. Lodge keeps the quoted text, timestamp and version
you cited, even after corrections. The note stays with you after feedback
release, and saving it leaves the scorecard untouched. A declined decision
blocks transcript access and citations. You can still write an ordinary
private interview note in the kit.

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

Next: [Offers and the hire](offers.md).


## Draft interview days

Under Settings, choose the job in Interviewer pools. Record each member's employer-declared qualifications, time zone, working weekdays and hours, daily session cap, required break and explicitly recorded availability. Give the source of each declaration. Declare room availability and busy times there too. Saving preserves the earlier pool version.

On an active application's Interviews tab, open Build draft alternatives. Record the candidate's time zone, availability and break, then choose up to three interview-plan sessions. Supply proposed starts in the candidate's zone, required qualifications, required panel size, required people, optional people and a declared room. Excluding an unavailable panellist lets you explore substitutes; revise a required-person choice if it names that person.

Lodge checks these declarations and existing native bookings, shows up to five feasible alternatives, and explains conflicts or omitted optional attendance. Each participant's displayed time uses their declared zone, including daylight saving. If the search limit is reached, unlisted combinations remain unknown.

Reviewing an alternative records a human's review of that exact draft. Changes to members, assignments or configuration make it stale and require a new draft. Restored draft reviews require fresh planning.

## Replace a panellist and let the candidate rebook

Under **Interviews**, open **Find a substitute** for the upcoming interview.
Choose the outgoing panellist and enter the qualifications, recorded candidate
availability and proposed times. Lodge keeps the other panellists and checks the
recorded constraints for each proposed substitute.
If anyone has already recorded a decision about recording, schedule a new
interview for the new panel. The prior decisions and evidence belong to the
original interview.

Review the panel and times you want to offer, then press **Apply substitute and
offer new times**. This clears the old booking, updates the existing interview
kit and opens rebooking. The invited candidate signs in at `/candidate` and
chooses the interview under **Interviews**. Lodge rechecks local conflicts when
the candidate picks a time. The panel can download the new calendar invitation
after booking, and prior scorecards follow the existing feedback release rules.

If the offered times no longer work, open **Revise rebooking times** on the
pending interview. Keep the current panel or select another panellist to
replace, then enter different times. Review the new offer before publishing
it. The candidate opens the same interview to pick from the current offer.
If the interview uses a declared room, it needs a current room declaration.
Panellists with the previous offer open must reload before editing availability.

Lodge uses recorded availability and local bookings. Share the candidate sign-in
link with the candidate. Connected calendar checks, provider event updates and
notice delivery require separate integrations.
