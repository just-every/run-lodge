export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
export const paragraphs = (v: string) => esc(v).split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('')

export function privacyNoticeHtml(value: string) {
  if (/^https?:\/\/\S+$/i.test(value) && URL.canParse(value)) {
    const url = new URL(value)
    if (!url.username && !url.password) return `<p><a href="${esc(url.href)}">${esc(value)}</a></p>`
  }
  return paragraphs(value)
}
