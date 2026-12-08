import {describe, expect, it} from 'vitest'
import {looksOfficialChromeBinaryPath} from '../../browsers-lib/official-chrome'

// Branded Chrome drops --load-extension on every channel, so each channel's
// install path has to read as branded Chrome.
describe('telling branded Chrome from its path', () => {
  it.each([
    [
      'macOS stable',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    ],
    [
      'macOS Beta',
      '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta'
    ],
    [
      'macOS Dev',
      '/Applications/Google Chrome Dev.app/Contents/MacOS/Google Chrome Dev'
    ],
    [
      'macOS Canary',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary'
    ],
    [
      'Windows stable',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    ],
    [
      'Windows Beta',
      'C:\\Program Files\\Google\\Chrome Beta\\Application\\chrome.exe'
    ],
    [
      'Windows Dev',
      'C:\\Program Files\\Google\\Chrome Dev\\Application\\chrome.exe'
    ],
    [
      'Windows Canary',
      'C:\\Users\\me\\AppData\\Local\\Google\\Chrome SxS\\Application\\chrome.exe'
    ],
    ['Linux stable', '/opt/google/chrome/chrome'],
    ['Linux Beta', '/opt/google/chrome-beta/chrome'],
    ['Linux Dev', '/opt/google/chrome-unstable/chrome'],
    ['Linux Canary', '/opt/google/chrome-canary/chrome'],
    ['Linux stable command', '/usr/bin/google-chrome'],
    ['Linux stable command by name', '/usr/bin/google-chrome-stable'],
    ['Linux Beta command', '/usr/bin/google-chrome-beta'],
    ['Linux Dev command', '/usr/bin/google-chrome-unstable'],
    ['Linux Canary command', '/usr/bin/google-chrome-canary']
  ])('reads %s as branded Chrome', (_channel, binary) => {
    expect(looksOfficialChromeBinaryPath(binary)).toBe(true)
  })

  it.each([
    [
      'Chrome for Testing',
      '/cache/chrome/mac_arm-158.0.8127.88/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
    ],
    ['Chromium on Linux', '/usr/bin/chromium'],
    [
      'Chromium on Windows',
      'C:\\Program Files\\Chromium\\Application\\chrome.exe'
    ],
    [
      'Edge',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    ],
    [
      'a folder that only starts like a channel',
      '/opt/google/chrome-remote-desktop/chrome'
    ],
    [
      'a command that only starts like a channel',
      '/usr/bin/google-chrome-wrapper'
    ],
    ['nothing', '']
  ])('reads %s as another browser', (_what, binary) => {
    expect(looksOfficialChromeBinaryPath(binary)).toBe(false)
  })
})
