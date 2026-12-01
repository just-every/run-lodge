# Getting started

Run Lodge on your own computer, sign in as the owner and set up your business.

Lodge is free and open source under the MIT license. It runs on your computer
with the `rer` command, keeps every record in a local database you own, and
needs no account with anyone.

## 1. Get Lodge and start it

Install rer, then clone and set up Lodge:

```sh
curl -fsSL https://runeditrun.com/install.sh | sh
rer install just-every/run-lodge
cd run-lodge
rer setup --owner-email you@example.com
rer dev
```

Git is required. Lodge runs on macOS, Linux or Windows with WSL2. The installer
brings Node and pnpm. If it prints a line to put rer on your PATH, run that
after installing rer.

Setup asks for the applicant privacy notice, accommodation contact and applicant
data retention period. When Lodge is ready, `rer dev` prints a link that opens it
signed in as you.

> Treat the link `rer dev` prints as a password: anyone who opens it is signed
> in as you.

## 2. Finish setup

The link opens **Finish setup**. Check that the name and email are yours, tick
**I confirm this owner account is ready to use.** and press **Finish setup**.
If the link opens the workspace directly, continue with its business form.

Lodge then opens on **Welcome to Lodge**. Save your business:

- **Business name**, shown in the workspace and on the public careers pages.
- **Accommodation contact**, the email or phone applicants use to ask for
  adjustments.
- **Time zone your business works in**, filled in with your computer's zone.
  Interview times, history and applicant receipts read in this zone wherever
  Lodge is opened, so a Thursday panel is Thursday for everyone.
- **Applicant data retention period (days)**, the number of days your company
  keeps applicant records. See
  [Retention and deletion](retention.md).
- **Scorecards fall due (hours after the interview ends)**, 24 to begin with.
  Your work and the interviewer activity report use this interval.
- **Jurisdiction note**, where you hire, for your own legal review.
- **Applicant privacy notice**, the text or public URL applicants review. Each
  change becomes a new version, and every application records the version the
  applicant saw.

Review the answers from setup and press **Save business settings**. The
**Overview** opens with your **Getting started** steps. You can draft a vacancy
while any of the three applicant settings are missing. The owner must save
all three under **People → Business** before publishing. Once your jobs have applications, Lodge opens on the
job board instead.

## Stop and start again

`rer dev --stop` stops Lodge. `rer dev` starts it again with everything as you
left it. To sign in again during local development, run `rer dev` from the
same checkout and open the private `RER_OPEN` URL it prints.

Next, [create your first vacancy](first-vacancy.md) or
[adapt Lodge for your business](adapting-lodge.md).
