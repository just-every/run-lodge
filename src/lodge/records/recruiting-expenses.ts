import { cleared, managesVacancy, requireRole } from '../core/access'
import type { State } from '../core/state'
import { isCalendarDate } from '../core/time'
import { integer, requireThat, text, uid, type Actor, type Data } from '../core/types'

export function recordRecruitingExpense(s: State, a: Actor, b: Data) {
  requireRole(a, 'admin', 'manager')
  const job = s.find('vacancy', b.vacancy)
  requireThat(job && cleared(a, job, 'confidential') && managesVacancy(a, job), 'Job not found', 404)
  requireThat(!job.imported, 'Imported jobs are kept as history', 409)
  requireThat(isCalendarDate(b.date), 'Expense date must be a valid calendar date')
  const expense = s.put('recruiting-expense', uid(), {
    vacancy: job.id,
    date: b.date,
    label: text(b.label, 'Expense description'),
    amountCents: integer(b.amountCents, 'Amount (USD cents)', 1, 100_000_000_00),
  })
  s.audit(a, 'recruiting-expense-recorded', 'vacancy:' + job.id, { expense: expense.id, date: expense.date, amountCents: expense.amountCents })
  return expense
}
