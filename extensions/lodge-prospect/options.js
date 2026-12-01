const input = document.querySelector('#origin')
const status = document.querySelector('#status')
document.querySelector('#unavailable').hidden = location.hash !== '#unavailable'

chrome.storage.local.get('lodgeOrigin').then(({ lodgeOrigin }) => { input.value = lodgeOrigin ?? '' })

document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault()
  try {
    const url = new URL(input.value)
    const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost') ||
      url.hostname === '127.0.0.1' || url.hostname === '[::1]'
    if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) || url.username || url.password) {
      throw new Error('Use an HTTPS workspace address, or a local HTTP address for development.')
    }
    await chrome.storage.local.set({ lodgeOrigin: url.origin })
    input.value = url.origin
    status.textContent = 'Workspace saved.'
  } catch (error) {
    status.textContent = error.message
  }
})
