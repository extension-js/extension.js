import {describe, expect, it} from 'vitest'
import {usesExecuteScriptFunctionKey} from '../warn-gecko-execute-script-function'

describe('usesExecuteScriptFunctionKey', () => {
  it.each([
    ['chrome.scripting.executeScript({target: {tabId}, function: run})'],
    ['browser.scripting.executeScript({function: () => 1, target: {tabId}})'],
    [
      'chrome.scripting.executeScript({target:{tabId:t.id},function:()=>{document.title="x"}})'
    ],
    ['chrome?.scripting?.executeScript({target, "function": run})']
  ])('finds the key in %s', (source) => {
    expect(usesExecuteScriptFunctionKey(source)).toBe(true)
  })

  it.each([
    ['chrome.scripting.executeScript({target: {tabId}, func: run})'],
    ['chrome.scripting.executeScript({target: {tabId}, files: ["a.js"]})'],
    ['chrome.tabs.executeScript(tabId, {code: "1"})'],
    ['const options = {function: run}']
  ])('stays quiet for %s', (source) => {
    expect(usesExecuteScriptFunctionKey(source)).toBe(false)
  })
})
