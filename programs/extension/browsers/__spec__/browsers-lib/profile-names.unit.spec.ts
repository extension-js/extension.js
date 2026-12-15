import {describe, expect, it} from 'vitest'
import {nameNewProfile} from '../../browsers-lib/profile-names'

describe('nameNewProfile', () => {
  it('names a profile with three words a folder can carry', () => {
    for (let run = 0; run < 200; run++) {
      expect(nameNewProfile(() => false)).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/)
    }
  })

  it('draws again while the name is taken', () => {
    const draws = [0, 0, 0, 1, 1, 1]
    const asked: string[] = []
    const name = nameNewProfile(
      (candidate) => asked.push(candidate) === 1,
      () => draws.shift() ?? 0
    )

    expect(asked).toHaveLength(2)
    expect(asked[0]).not.toBe(asked[1])
    expect(name).toBe(asked[1])
  })

  it('still answers a free name when every draw is taken', () => {
    const name = nameNewProfile(
      () => true,
      () => 0
    )

    expect(name).toMatch(/^[a-z]+-[a-z]+-[a-z]+-[a-z0-9]+$/)
  })
})
