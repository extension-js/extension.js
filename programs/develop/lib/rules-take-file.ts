// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

function conditionTakes(condition: unknown, file: string): boolean {
  if (condition instanceof RegExp) return condition.test(file)
  if (typeof condition === 'string') return file.startsWith(condition)

  if (Array.isArray(condition)) {
    return condition.some((entry) => conditionTakes(entry, file))
  }

  if (typeof condition === 'function') {
    try {
      return !!condition(file)
    } catch {
      return false
    }
  }

  return false
}

// Whether a rule written for this file exists, at any depth: a rule with a
// `test` owns the file, one without passes the question to its children.
export function rulesTakeFile(rules: unknown, file: string): boolean {
  if (!Array.isArray(rules)) return false

  return rules.some((rule) => {
    if (!rule || typeof rule !== 'object') return false

    const {test, oneOf, rules: nested} = rule as Record<string, unknown>

    if (test !== undefined) return conditionTakes(test, file)

    return rulesTakeFile(oneOf, file) || rulesTakeFile(nested, file)
  })
}
