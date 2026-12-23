const DOCUMENT_TYPE = /(?<![.\w$])typeof\s+document\b(?!\s*[.[(])/g
const ANSWER = '"undefined"'

// A service worker has no document, so a branch behind `typeof document`
// never runs there. Answering the test lets the bundler leave out what only
// that branch imports. The answer keeps the length, so no column moves.
export function answerDocumentType(source: string): string {
  if (!source.includes('import(') || !source.includes('document')) {
    return source
  }

  return source.replace(DOCUMENT_TYPE, (asked) =>
    asked.length >= ANSWER.length && !asked.includes('\n')
      ? ANSWER.padEnd(asked.length)
      : asked
  )
}

export default function workerDocumentGuardLoader(source: string): string {
  return answerDocumentType(source)
}
