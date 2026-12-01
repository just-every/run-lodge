import assert from 'node:assert/strict'
import { browserWidths } from './browser-widths.mjs'
import { current, session } from './browser-journey.mjs'
import { zip } from './zip.mjs'

export async function greenhousePage(browser, { root, origin }) {
  for (const width of browserWidths) {
    const { context, page } = await session(browser, root, origin, 'owner', width)
    try {
      const id = width
      const title = `Greenhouse estimator ${width}`
      const file = `greenhouse-${width}.zip`
      const json = (name, rows) => ({ name: name + '.json', bytes: Buffer.from(JSON.stringify(rows)) })
      const at = '2026-10-05T13:00:00.000Z'
      const pkg = zip([
        json('jobs', [{ id, name: title, status: 'closed' }]),
        json('candidates', [{ id, first_name: 'Lee', last_name: `Moreno ${width}`, created_at: at, tags: ['Conference'] }, { id: id + 1, first_name: 'Pat', last_name: `Vale ${width}`, created_at: at }]),
        json('applications', [{ id, job_id: id, candidate_id: id, stage_id: null, stage_name: null, status: 'rejected' }]),
        json('job_interview_stages', [{ id, job_id: id, name: 'Onsite', sort_order: 1 }]),
        json('application_stages', [{ id, application_id: id, job_interview_stage_id: id, entered_at: at, exited_at: at, current: false }]),
        json('attachments', [
          { id, application_id: id, candidate_id: id, filename: 'resume.txt', type: 'resume' },
          { id: id + 1, application_id: id, candidate_id: id, filename: 'missing.txt', type: 'resume' },
          { id: id + 2, application_id: null, candidate_id: id, filename: 'profile-resume.txt', type: 'resume' },
          { id: id + 3, application_id: null, candidate_id: id + 1, filename: 'pat-resume.txt', type: 'resume' },
        ]),
        json('scorecards', [{ id, application_id: id, status: 'complete', candidate_rating: 'yes', notes: 'Source interview feedback' }]),
        { name: `resumes/${id}/resume.txt`, bytes: Buffer.from('Original resume bytes\r\n') },
        { name: `resumes/${id + 2}/profile-resume.txt`, bytes: Buffer.from('Original profile resume bytes\r\n') },
        { name: `resumes/${id + 3}/pat-resume.txt`, bytes: Buffer.from('Original candidate-only resume bytes\r\n') },
      ])
      const tab = name => page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name, exact: true }).click()
      await tab('Move in')
      await page.getByLabel('Import source').selectOption('greenhouse')
      await page.getByLabel('Greenhouse snapshot ZIP').setInputFiles({ name: file, mimeType: 'application/zip', buffer: pkg })
      await page.getByRole('button', { name: 'Preview package' }).click()
      await page.getByRole('heading', { name: `Preview of ${file}` }).waitFor()
      const scorecards = page.getByRole('row').filter({ hasText: 'Scorecards' })
      assert.equal(await scorecards.getByRole('cell').last().textContent(), '1')
      await page.getByText(`resumes/${id + 1}/missing.txt`, { exact: false }).waitFor()
      await page.getByText('Fields kept in the journal only', { exact: true }).click()
      await page.getByText('candidates.json · tags', { exact: true }).waitFor()
      const { scroll, viewport } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, viewport: innerWidth }))
      assert.ok(scroll <= viewport + 1, 'Move in preview fits the viewport')
      assert.ok(!(await current(context, origin)).vacancies.some(v => v.title === title))
      await page.getByRole('button', { name: 'Commit this exact preview' }).click()
      await page.getByText(/Import completed/).waitFor()
      await tab('Candidates')
      const candidateHref = await page.getByRole('row').filter({ hasText: `Pat Vale ${width}` }).getByRole('link', { name: 'pat-resume.txt' }).getAttribute('href')
      const candidateDownload = await context.request.get(origin + candidateHref)
      assert.equal(candidateDownload.status(), 200)
      assert.equal(await candidateDownload.text(), 'Original candidate-only resume bytes\r\n')
      await page.getByRole('button', { name: title, exact: true }).click()
      await page.getByText(/Imported from Greenhouse at “Onsite” with status rejected/).waitFor()
      await page.getByRole('tab', { name: 'Scorecards' }).click()
      await page.getByText('Source interview feedback', { exact: true }).waitFor()
      await page.getByRole('tab', { name: 'Documents' }).click()
      const href = await page.getByRole('link', { name: 'resume.txt', exact: true }).getAttribute('href')
      const download = await context.request.get(origin + href)
      assert.equal(download.status(), 200)
      assert.equal(await download.text(), 'Original resume bytes\r\n')
      const profileHref = await page.getByRole('link', { name: 'profile-resume.txt', exact: true }).getAttribute('href')
      const profileDownload = await context.request.get(origin + profileHref)
      assert.equal(profileDownload.status(), 200)
      assert.equal(await profileDownload.text(), 'Original profile resume bytes\r\n')
    } finally { await context.close() }
  }
}
