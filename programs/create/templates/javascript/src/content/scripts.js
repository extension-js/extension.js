import createContentApp from './ContentApp.js'
import './styles.css'

console.log('[From the page context] Hello from content_scripts!')

/**
 * Extension.js content_script entrypoint. The framework calls this on
 * injection and calls the returned function on HMR/teardown to clean up.
 * Do not invoke it yourself.
 */
export default function initial() {
  const rootDiv = document.createElement('div')
  rootDiv.setAttribute('data-extension-root', 'true')
  // Isolate the host from page styles (e.g. example.com ships div{opacity:.8},
  // which would otherwise fade the whole widget): the shadow DOM only protects
  // descendants; the host element itself still takes page CSS.
  rootDiv.style.cssText = 'all: initial !important'
  document.body.appendChild(rootDiv)

  // Injecting content_scripts inside a shadow dom
  // prevents conflicts with the host page's styles.
  // This way, styles from the extension won't leak into the host page.
  const shadowRoot = rootDiv.attachShadow({mode: 'open'})

  const styleElement = document.createElement('style')
  shadowRoot.appendChild(styleElement)

  fetchCSS().then((response) => (styleElement.textContent = response))

  // Render ContentApp inside shadow root
  const container = createContentApp()
  shadowRoot.appendChild(container)

  // The sidebar asks this page for its title over runtime messaging, and the
  // answer leaves with the UI on teardown so a reload never answers twice.
  chrome.runtime.onMessage.addListener(answerPageTitle)

  return () => {
    chrome.runtime.onMessage.removeListener(answerPageTitle)
    rootDiv.remove()
  }
}

function answerPageTitle(message, _sender, sendResponse) {
  if (!message || message.type !== 'getPageTitle') return

  sendResponse({title: document.title, url: location.href})
}

async function fetchCSS() {
  const cssUrl = new URL('./styles.css', import.meta.url)
  const response = await fetch(cssUrl)

  if (!response.ok) {
    throw new Error(`Could not load ${cssUrl}: ${response.status}`)
  }

  return response.text()
}
