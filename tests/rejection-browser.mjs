import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browserWidths } from './browser-widths.mjs'
import { api, current, session } from './browser-journey.mjs'
import { messageTemplateJob } from './message-template-flow.mjs'

export async function rejectionPage(browser, { root, origin, evidence, ownerEmail }) {
  const managerEmail = 'manager@dev.localhost'
  const capture = async (page, name, width) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' fits')
    await page.screenshot({ path: join(evidence, `rejection-${name}-${width}.png`), fullPage: true })
  }
  for (const width of browserWidths) {
    const owner = await session(browser, root, origin, 'owner', width)
    const manager = await session(browser, root, origin, 'manager', width)
    try {
      const run = (op, body) => api(owner.context, origin, op, body)
      const { job, spanish } = await messageTemplateJob(run, ownerEmail, managerEmail, ' ' + width)
      const candidate = { name: 'Lucía Cárdenas ' + width, email: `rejection-${width}@example.test`, noticeVersion: '1', consent: 'yes' }
      const response = await owner.context.request.post(origin + '/jobs/' + spanish, { headers: { origin }, form: candidate })
      assert.equal(response.status(), 200, await response.text())
      const app = (await current(manager.context, origin)).applications.find(a => a.candidateName === candidate.name)
      const template = { name: 'Rechazo ' + width, subject: 'Decisión sobre tu solicitud ' + width, body: 'Hola {candidate_name}, gracias por tu interés.' }
      await run('rejection-template', { name: 'English only ' + width, subject: 'Your application', body: 'Thank you for applying.' })
      const ownerNav = owner.page.getByRole('navigation', { name: 'Workspace' })
      await ownerNav.getByRole('button', { name: 'People', exact: true }).click()
      const settings = owner.page.getByRole('region', { name: 'Rejection reasons and templates' })
      await settings.getByLabel('Template name').fill(template.name)
      await settings.getByLabel('Application language').fill('es')
      await settings.getByLabel('Subject').fill(template.subject)
      await settings.getByLabel('Message', { exact: false }).fill(template.body)
      await settings.getByRole('button', { name: 'Save template', exact: true }).click()
      await settings.getByText(template.name, { exact: true }).waitFor()
      await capture(owner.page, 'settings', width)

      const templateId = (await current(owner.context, origin)).rejectionTemplates.find(t => t.name === template.name).id
      await manager.page.goto(origin + '/app?application=' + app.id)
      const panel = manager.page.getByRole('region', { name: 'Application of ' + candidate.name })
      await panel.getByText('Reject or record a withdrawal', { exact: true }).click()
      await panel.getByLabel('Why it closes').selectOption('rejected:skills')
      await panel.getByLabel('Rejection email').selectOption('now')
      const choices = panel.getByRole('combobox', { name: /^Template/ })
      assert.ok(!(await choices.textContent()).includes('English only'))
      await choices.selectOption(templateId)
      await panel.getByRole('button', { name: 'Close application', exact: true }).click()
      const emails = panel.getByRole('region', { name: 'Rejection emails' })
      await emails.getByText(template.subject, { exact: true }).click()
      await emails.getByText('Hola ' + candidate.name + ', gracias por tu interés.', { exact: true }).waitFor()
      await emails.getByRole('combobox', { name: /^Approver/ }).selectOption(ownerEmail)
      await emails.getByRole('button', { name: 'Request approval for this text' }).click()
      await emails.getByText(/Awaiting approval from/).waitFor()

      const approval = (await current(owner.context, origin)).approvals.find(a => a.terms.subject === template.subject && a.status === 'pending')
      await owner.page.goto(origin + '/app?approval=' + approval.id)
      const card = owner.page.locator('#approval-' + approval.id)
      await card.getByText('Application language', { exact: true }).waitFor()
      await card.getByText('es', { exact: true }).waitFor()
      await card.getByText(candidate.email, { exact: true }).waitFor()
      await card.getByLabel('Decision').selectOption('approved')
      await card.getByLabel('Reason', { exact: true }).fill('Reviewed Spanish recipient and text')
      await capture(owner.page, 'approval', width)
      await card.getByRole('button', { name: 'Record decision' }).click()
      await card.waitFor({ state: 'hidden' })

      await emails.getByRole('button', { name: 'Refresh rejection emails' }).click()
      const link = emails.getByRole('link', { name: 'Download unsent rejection (.eml)' })
      await link.waitFor()
      await capture(manager.page, 'due-download', width)
      const [download] = await Promise.all([manager.page.waitForEvent('download'), link.click()])
      assert.match(download.suggestedFilename(), /\.eml$/)
      const chunks = []
      for await (const chunk of await download.createReadStream()) chunks.push(chunk)
      assert.match(Buffer.concat(chunks).toString('utf8'), /X-Unsent: 1/)
      const href = await link.getAttribute('href')
      await panel.getByLabel('Reopen into').selectOption(job.stages[0].id)
      await panel.getByLabel('Reason (kept in the history)', { exact: true }).fill('Review additional qualifications')
      await panel.getByRole('button', { name: 'Reopen', exact: true }).click()
      await link.waitFor({ state: 'hidden' })
      await emails.getByText(/Application reopened/).waitFor()
      assert.equal((await manager.context.request.get(origin + href)).status(), 409)
    } finally {
      await manager.context.close()
      await owner.context.close()
    }
  }
}
