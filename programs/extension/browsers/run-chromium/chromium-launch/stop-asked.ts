let stopAsked = false

// A browser that was told to close stops answering before it is gone, and
// that silence is the close going as asked, not a stalled browser.
export function markChromiumStopAsked() {
  stopAsked = true
}

export function isChromiumStopAsked(): boolean {
  return stopAsked
}

export function __resetChromiumStopAskedForTest() {
  stopAsked = false
}
