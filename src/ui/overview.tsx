import { Referrals } from './referrals'
import type { PageProps } from './app'
import { daysSince, recent, since, weekday } from './format'
import { Icon, type IconName } from './icons'
import { preparer, count, person } from './names'
import { Avatar, Status, type D } from './shared'
import { BusinessForm } from './people'
import { columns, openProposals, proposalApplication } from './pipeline/facts'
import { Tasks } from './tasks'
import { InterviewerActivity } from './activity-report'
import { YourWork } from './your-work'
import { InternalJobs } from './internal'
import { Alerts, NotificationSettings } from './notifications'
import { home } from '../lodge/views/home'

export function Overview({ w, mutate, go, follow }: PageProps) {
  const { actor } = w
  if (!w.business) {
    return actor.owner
      ? <div className="page narrow"><h1>Welcome to Lodge</h1><p className="lead">Enter your business details to start drafting vacancies. Before publishing, provide your applicant privacy notice, accommodation contact and applicant data retention period.</p><BusinessForm w={w} mutate={mutate} /></div>
      : <div className="page narrow"><h1>Lodge is not set up yet</h1><p className="lead">The owner has not finished setting up this business.</p></div>
  }
  if (!actor.owner && !actor.roles.length) return <div className="page narrow"><h1>No Lodge role yet</h1><p className="lead">You are signed in as {actor.email}. Ask the owner or a hiring admin to add you under People with the role you need.</p></div>
  const work = home(w)
  const pending = w.approvals.filter((x: D) => x.status === 'pending'), mine = pending.filter((x: D) => x.approver === actor.email)
  const open = w.vacancies.filter((v: D) => v.status === 'open')
  const decisions = [...new Set(openProposals(w).map(proposalApplication).filter(Boolean))] as string[]
  const steps = [
    { done: w.members.length > 1, label: 'Add your hiring team', tab: 'People' },
    { done: w.vacancies.some((v: D) => !v.imported), label: 'Create a vacancy with its pay range and headcount', tab: 'Vacancies' },
    { done: w.vacancies.some((v: D) => v.rubrics?.length), label: 'Agree stages, rubric and interview plan', tab: 'Vacancies' },
    { done: open.length > 0, label: 'Get approval and publish the application page', tab: 'Vacancies' },
  ]
  const others = [...new Set(pending.filter((x: D) => x.approver !== actor.email).map((x: D) => person(w, x.approver)))]
  const tiles: [string, number, IconName, string][] = [
    ['Open vacancies', w.totals?.openVacancies ?? open.length, 'vacancies', count(w.vacancies.filter((v: D) => v.status === 'draft' && !v.imported).length, 'draft')],
    ['Active applications', w.totals?.activeApplications ?? w.applications.filter((a: D) => a.status === 'active').length, 'applications', count(w.applications.filter((a: D) => a.status === 'active' && daysSince(a.submittedAt) < 7).length, 'new this week', 'new this week')],
    ['Approvals pending', pending.length, 'approvals', mine.length ? `${mine.length} with you` : others.length ? `with ${others.join(', ')}` : 'none waiting'],
    ['Scorecards to write', work.counts.scorecards, 'clock', count(work.scorecards.filter((x: D) => x.overdue).length, 'overdue', 'overdue')],
  ]
  const retention = w.retention?.due.length ?? 0
  return <div className="page wide">
    <h1>{w.business.name}</h1>
    {!actor.agent && (actor.owner || actor.roles.includes('admin') || actor.roles.includes('compliance')) && <p><a href="/enterprise/applicant-flow">Applicant flow and voluntary self-identification</a></p>}
    {(actor.owner || actor.roles.some((r: string) => ['admin', 'manager'].includes(r))) && <p><button className="link" onClick={() => follow('/app?report=cohort')}>Recruiting cohort report</button></p>}
    {steps.some(s => !s.done) && (actor.owner || actor.roles.includes('admin')) && <section className="card"><h2>Getting started</h2><ol className="steps">{steps.map(s => <li key={s.label} className={s.done ? 'done' : ''}>{s.done && <span className="visually-hidden">Done: </span>}<button className="link" onClick={() => go(s.tab)}>{s.label}</button></li>)}</ol></section>}
    <section className="metrics">{tiles.map(([label, n, icon, note]) => <article key={label}><span className="metric-icon"><Icon name={icon} /></span><small>{label}</small><strong>{n}</strong><span className="metric-note">{note}</span></article>)}</section>
    {(mine.length > 0 || retention > 0) && <p className="actions">
      {mine.length > 0 && <button className="primary" onClick={() => go('Approvals')}>Review {count(mine.length, 'approval')}</button>}
      {retention > 0 && <button onClick={() => go('Retention')}>{retention === 1 ? '1 candidate record is past its' : `${retention} candidate records are past their`} retention date</button>}
    </p>}
    <div className="pair">
      <div>
        {w.notifications.length > 0 && <section className="card"><h2>For your attention</h2><ul className="list rich">{w.notifications.map((n: D) => <li key={n.id}><button onClick={() => n.application ? go('Applications', { app: n.application, job: undefined }) : undefined}><Icon name="clock" /><span><strong>{n.kind === 'task-due' ? `${n.overdue ? 'Overdue' : 'Due today'}: ${n.reason}` : n.kind === 'esign' ? n.title : `${person(w, n.by)} corrected a released scorecard`}</strong><small>{[n.application ? w.applications.find((a: D) => a.id === n.application)?.candidateName : w.candidates.find((c: D) => c.id === n.candidate)?.name, n.kind === 'task-due' ? (n.by !== w.actor.email ? 'set by ' + person(w, n.by) : '') : n.reason, n.kind === 'task-due' ? n.at : recent(n.at)].filter(Boolean).join(' · ')}</small></span></button></li>)}</ul></section>}
        <Alerts w={w} mutate={mutate} follow={follow} />
        <Tasks w={w} mutate={mutate} go={go} />
        <InterviewerActivity w={w} go={go} />
        {decisions.length > 0 && <section className="card"><h2>Waiting for your decision</h2><ul className="list rich">{decisions.map(id => {
          const a = w.applications.find((x: D) => x.id === id), ps = openProposals(w).filter((p: D) => proposalApplication(p) === id)
          return a && <li key={id}><button onClick={() => go('Applications', { app: id, job: a.vacancy })}><Avatar name={a.candidateName} size="sm" /><span><strong>{a.candidateName}</strong><small>{count(ps.length, 'option')} from {preparer(w, ps[0])} · {recent(ps[0].proposedAt)}</small></span><Status tone="alert">your decision</Status></button></li>
        })}</ul></section>}
        {open.length > 0 && <section className="card"><h2>Open jobs</h2><ul className="list rich">{open.map((v: D) => {
          const apps = w.applications.filter((a: D) => a.vacancy === v.id && a.status !== 'spam'), split = columns(v, apps).filter(c => c.id !== 'closed').map(c => c.apps.length)
          return <li key={v.id}><button onClick={() => go('Applications', { job: v.id, app: null })}><span><strong>{v.title}</strong><small>{count(apps.length, 'application')} · by stage {split.join(' · ')}{v.publishedAt ? ` · open ${since(v.publishedAt)}` : ''}</small></span></button></li>
        })}</ul></section>}
        {(w.coordination.missingScorecards.length > 0 || w.coordination.awaitingTimes.length > 0) && <section className="card">
          <h2>Coordination</h2>
          {!actor.agent && w.coordination.missingAvailability.length > 0 && <p><button className="link" onClick={() => go('Proposals')}>Track panel availability</button></p>}
          <ul className="list rich">{w.coordination.missingScorecards.map((m: D) => <li key={m.interview + m.interviewer}><button onClick={() => go('Applications', { app: m.application, job: undefined })}><Icon name="clock" /><span><strong>{person(w, m.interviewer)}: scorecard not submitted</strong><small>{m.title.split(':')[0]} with {w.applications.find((a: D) => a.id === m.application)?.candidateName} · {weekday(m.since)} · {daysSince(m.since) ? `${count(daysSince(m.since), 'day')} ago` : 'today'}</small></span></button></li>)}
            {w.coordination.awaitingTimes.map((t: D) => <li key={t.interview}><button onClick={() => go('Applications', { app: t.application, job: undefined })}><Icon name="calendar" /><span><strong>{w.applications.find((a: D) => a.id === t.application)?.candidateName}: times proposed</strong><small>{t.title.split(':')[0]} · {t.responded.length} of {t.best[0]?.of ?? t.responded.length} on the panel and the candidate have answered</small></span></button></li>)}</ul>
        </section>}
      </div>
      <YourWork w={w} follow={follow} mutate={mutate} />
      <Referrals w={w} mutate={mutate} />
      <InternalJobs w={w} mutate={mutate} />
      <NotificationSettings w={w} mutate={mutate} />
    </div>
  </div>
}
