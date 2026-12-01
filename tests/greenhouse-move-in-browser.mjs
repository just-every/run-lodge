import assert from 'node:assert/strict'
import { join } from 'node:path'
import { current, session } from './browser-journey.mjs'
import { browserWidths } from './browser-widths.mjs'
import { folderEntries, zip } from './zip.mjs'

export async function greenhouseMoveInPage(browser, { root, origin }) {
  const { context, page } = await session(browser, root, origin, 'owner', browserWidths[0])
  try {
    const navigate = name => page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name, exact: true }).click()
    await navigate('Move in')
    const source = page.getByLabel('Import source')
    await source.selectOption('greenhouse')
    const upload = { name: 'greenhouse-s3.zip', mimeType: 'application/zip', buffer: zip(await folderEntries(join(root, 'fixtures/greenhouse-bic-s3'))) }
    const preview = async () => {
      await page.getByLabel('Greenhouse export ZIP').setInputFiles(upload)
      await page.getByRole('button', { name: 'Preview package' }).click()
      await page.getByRole('heading', { name: 'Preview of greenhouse-s3.zip' }).waitFor()
    }
    await preview()
    await page.getByText('CSV row counts and fields without a Lodge mapping').click()
    await page.getByText(/notes \(1\)/).waitFor()
    await page.getByText(/additional contact rows skipped/).waitFor()
    assert.ok(!(await current(context, origin)).candidates.some(c => c.imported?.source === 'greenhouse'))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await source.selectOption('workable')
    assert.equal(await page.getByRole('button', { name: 'Commit this exact preview' }).count(), 0)
    await source.selectOption('greenhouse')
    await preview()
    await page.getByRole('button', { name: 'Commit this exact preview' }).click()
    await page.getByText(/Import completed/).waitFor()
    const batch = page.locator('tr').filter({ hasText: 'greenhouse-s3.zip' })
    await batch.getByText('Greenhouse', { exact: true }).waitFor()
    const records = await current(context, origin)
    assert.ok(records.candidates.some(c => c.name === 'Inés Muñoz' && c.imported?.source === 'greenhouse'))
    await navigate('Vacancies')
    await page.getByRole('button', { name: 'Open Project Engineer, Rail & Transit' }).click()
    await page.getByText('Imported from Greenhouse (open). This vacancy stays in history.').waitFor()
    await navigate('Candidates')
    await page.locator('tr').filter({ hasText: 'Inés Muñoz' }).getByRole('button', { name: 'Project Engineer, Rail & Transit' }).click()
    await page.getByText(/Imported from Greenhouse: source stage “Onsite, "Panel"”/).waitFor()
    await navigate('Move in')
    const [undo] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/lodge/import/undo'),
      batch.getByRole('button', { name: 'Undo unchanged records' }).click(),
    ])
    assert.equal(undo.status(), 200, await undo.text())
    assert.equal((await undo.json()).job.state, 'undone')
    await batch.getByText('Undone', { exact: true }).waitFor()
    assert.ok(!(await current(context, origin)).candidates.some(c => c.imported?.source === 'greenhouse'))
    await batch.getByRole('button', { name: 'Details' }).click()
    await page.getByText(/Original files kept:/).waitFor()
  } finally { await context.close() }
}
