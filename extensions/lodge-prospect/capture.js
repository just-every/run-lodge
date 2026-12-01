chrome.action.onClicked.addListener(async tab => {
  const { lodgeOrigin } = await chrome.storage.local.get('lodgeOrigin')
  if (!lodgeOrigin) {
    await chrome.runtime.openOptionsPage()
    return
  }
  try {
    const url = new URL(tab.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error()
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const selection = window.getSelection()
        const range = selection?.rangeCount && selection.getRangeAt(0)
        // Ignore selections on inputs, including passwords, and editable fields.
        const node = range && range.commonAncestorContainer
        const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement
        return {
          url: location.href,
          text: element?.closest('input, textarea, [contenteditable]') ? '' : (selection?.toString() ?? '').slice(0, 4000).toWellFormed(),
        }
      },
    })
    if (!result || new URL(result.url).origin !== url.origin) throw new Error()
    const draft = new URLSearchParams({ 'prospect-url': result.url, 'prospect-text': result.text })
    await chrome.tabs.create({ url: lodgeOrigin + '/app#' + draft })
  } catch {
    await chrome.tabs.create({ url: chrome.runtime.getURL('options.html#unavailable') })
  }
})
