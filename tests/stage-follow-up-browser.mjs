import assert from 'node:assert/strict'
import { browserWidths } from './browser-widths.mjs'
import { current, session } from './browser-journey.mjs'

export async function stageFollowUpPage(browser, { root, origin, run, ownerEmail }) {
  const assignee = 'manager@dev.localhost'
  const question = await run('question', { text: 'Can you work the posted shift?', type: 'yes-no', required: false })
  for (const width of browserWidths) {
    const title = 'Shift follow-up ' + width, task = 'Confirm the published shift'
    const job = await run('vacancy', { title, location: 'Denver', headcount: 1, manager: assignee, compensation: { currency: 'USD', min: 6000000, max: 8000000, period: 'year' } })
    await run('rubric', { id: job.id, criteria: [{ name: 'Safe work', description: 'Explains safe operating steps' }] })
    await run('interview-plan', { id: job.id, plan: [{ name: 'Work review', stageName: 'Interview' }] })
    await run('job-questions', { id: job.id, questions: [{ question: question.id }] })
    const asked = await run('request-vacancy-approval', { id: job.id, approver: ownerEmail })
    await run('decide-approval', { id: asked.id, decision: 'approved', version: asked.version, reason: 'Reviewed the position' })
    await run('publish', { id: job.id })
    const owner = await session(browser, root, origin, 'owner', width)
    try {
      const { page } = owner
      await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Workflow sandbox', exact: true }).click()
      await page.getByLabel('Sandbox name').fill(title)
      await page.getByLabel('Source vacancy').selectOption(job.id)
      await page.getByRole('combobox', { name: /^Test data/ }).selectOption('synthetic')
      await page.getByLabel('Synthetic test cases (JSON array)').fill(JSON.stringify(['yes', 'no'].map(answer => ({ label: `Shift answer ${answer}`, answers: { [question.id]: answer } }))))
      await page.getByLabel('I selected synthetic test data; these are not live candidates or recipients').check()
      await page.getByRole('button', { name: 'Clone into sandbox', exact: true }).click()
      const box = page.getByRole('article', { name: `Sandbox ${title}`, exact: true })
      await box.getByLabel('Trigger stage').selectOption(job.stages[1].id)
      await box.getByLabel('Follow-up screening question').selectOption(question.id)
      await box.getByLabel('Answer that triggers the task').selectOption('yes')
      await box.getByRole('combobox', { name: /Follow-up assignee/ }).selectOption(assignee)
      await box.getByLabel('Follow-up task note').fill(task)
      await box.getByRole('button', { name: 'Save trial follow-up', exact: true }).click()
      assert.ok(await box.getByLabel('Trial a move into the follow-up stage for cases without a move').isChecked())
      const before = (await current(owner.context, origin)).tasks
      await box.getByRole('button', { name: 'Preview expected outcomes', exact: true }).click()
      await box.getByText(`Follow-up for ${assignee} due`, { exact: false }).waitFor()
      await box.getByText('No follow-up task for this case.', { exact: true }).waitFor()
      await box.getByText('Production tasks created by preview: 0.', { exact: true }).waitFor()
      assert.deepEqual((await current(owner.context, origin)).tasks, before)
      await box.getByLabel('I approve this exact reviewed configuration for production').check()
      await box.getByRole('button', { name: 'Deploy this reviewed version', exact: true }).click()
      const rollback = box.getByRole('button', { name: 'Rollback prior configuration', exact: true })
      await rollback.waitFor()
      assert.equal((await current(owner.context, origin)).vacancies.find(v => v.id === job.id).stageFollowUp.note, task)
      await rollback.click()
      await box.getByText('rolled-back', { exact: true }).waitFor()
      const restored = (await current(owner.context, origin)).vacancies.find(v => v.id === job.id)
      assert.deepEqual([restored.status, restored.stageFollowUp], ['open', null])
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'follow-up review fits the viewport')
    } finally { await owner.context.close() }
  }
}
