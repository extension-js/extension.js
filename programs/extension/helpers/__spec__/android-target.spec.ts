import {describe, expect, it, vi} from 'vitest'
import {
  androidFlagIn,
  androidFlagOutsideDev,
  androidTargetOf,
  androidTargetRefusal,
  withAndroidTarget
} from '../android-target'

describe('the Android device target', () => {
  it('is off unless a device flag was typed', () => {
    expect(androidTargetOf({})).toBeUndefined()
    expect(
      androidTargetOf({androidDevice: '  ', androidPackage: ''})
    ).toBeUndefined()
  })

  it('reads auto as the only device attached, and a serial as itself', () => {
    expect(androidTargetOf({androidDevice: 'auto'})).toEqual({device: true})
    expect(androidTargetOf({androidDevice: 'AUTO'})).toEqual({device: true})
    expect(androidTargetOf({androidDevice: 'emulator-5554'})).toEqual({
      device: 'emulator-5554'
    })
  })

  it('takes a package alone as the only device attached', () => {
    expect(androidTargetOf({androidPackage: 'org.mozilla.fenix'})).toEqual({
      device: true,
      appPackage: 'org.mozilla.fenix'
    })

    expect(
      androidTargetOf({
        androidDevice: 'R58M12',
        androidPackage: 'org.mozilla.fenix'
      })
    ).toEqual({device: 'R58M12', appPackage: 'org.mozilla.fenix'})
  })

  it('needs firefox alone and a browser to run', () => {
    expect(
      androidTargetRefusal({browsers: ['firefox'], noBrowser: false})
    ).toBeUndefined()

    expect(androidTargetRefusal({browsers: ['chrome'], noBrowser: false})).toBe(
      '--android-device runs Firefox for Android, so it needs --browser firefox alone (got: chrome).'
    )

    expect(
      androidTargetRefusal({browsers: ['firefox', 'chrome'], noBrowser: false})
    ).toContain('(got: firefox, chrome)')

    expect(
      androidTargetRefusal({browsers: ['firefox'], noBrowser: true})
    ).toContain('--no-browser runs it nowhere')
  })

  it('finds either flag in the arguments, in both spellings', () => {
    expect(androidFlagIn(['dev', '--android-device', 'auto'])).toBe(
      '--android-device'
    )

    expect(
      androidFlagIn(['start', '--android-package=org.mozilla.fenix'])
    ).toBe('--android-package')

    expect(androidFlagIn(['dev', '--browser', 'firefox'])).toBeUndefined()
  })

  it('says where the flag works when another command gets it', () => {
    expect(androidFlagOutsideDev('--android-device', 'start')).toBe(
      '--android-device is only supported on `extension dev` (got: start). Run `extension dev --browser firefox --android-device auto` to work on a device.'
    )

    expect(androidFlagOutsideDev('--android-package', undefined)).toContain(
      '(got: no command)'
    )
  })

  it('hands the target to the launcher beside the options it was given', async () => {
    const launcher = vi.fn(async (options: {browser: string}) => options)

    await withAndroidTarget(launcher, {device: true})({browser: 'firefox'})
    await withAndroidTarget(launcher, {
      device: 'emulator-5554',
      appPackage: 'org.mozilla.fenix'
    })({browser: 'firefox'})

    expect(launcher.mock.calls).toEqual([
      [{browser: 'firefox', androidDevice: true}],
      [
        {
          browser: 'firefox',
          androidDevice: 'emulator-5554',
          androidPackage: 'org.mozilla.fenix'
        }
      ]
    ])
  })
})
