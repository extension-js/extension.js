// ███╗   ██╗ ██████╗       ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗
// ████╗  ██║██╔═══██╗      ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗
// ██╔██╗ ██║██║   ██║█████╗██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝
// ██║╚██╗██║██║   ██║╚════╝██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗
// ██║ ╚████║╚██████╔╝      ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║
// ╚═╝  ╚═══╝ ╚═════╝       ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

export interface AndroidTarget {
  // True for the only device attached, or the serial of the one to use.
  device: string | true
  appPackage?: string
}

export const ANDROID_FLAGS = ['--android-device', '--android-package'] as const

export const ANDROID_DEVICE_HELP =
  'run on Firefox for Android over adb instead of a browser on this computer (firefox only). Pass a serial from `adb devices`, or `auto` for the only device attached'

export const ANDROID_PACKAGE_HELP =
  'the Firefox for Android build to run on the device, such as org.mozilla.fenix for Nightly. Implies --android-device auto. Defaults to the build accepting a debugger, then the release'

// Either flag picks the device target. A package alone means the only
// device attached, the same as `auto`.
export function androidTargetOf(opts: {
  androidDevice?: string
  androidPackage?: string
}): AndroidTarget | undefined {
  const device = String(opts.androidDevice ?? '').trim()
  const appPackage = String(opts.androidPackage ?? '').trim()

  if (!device && !appPackage) return undefined

  return {
    device: !device || device.toLowerCase() === 'auto' ? true : device,
    ...(appPackage ? {appPackage} : {})
  }
}

// Why a run cannot take the device target, or nothing when it can.
export function androidTargetRefusal(input: {
  browsers: string[]
  noBrowser: boolean
}): string | undefined {
  if (input.noBrowser) {
    return '--android-device runs the extension on a device, and --no-browser runs it nowhere. Pass one of the two.'
  }

  if (input.browsers.length !== 1 || input.browsers[0] !== 'firefox') {
    return `--android-device runs Firefox for Android, so it needs --browser firefox alone (got: ${input.browsers.join(', ')}).`
  }

  return undefined
}

// The first device flag typed, in either spelling, for a pre-parse refusal.
export function androidFlagIn(argv: string[]): string | undefined {
  return ANDROID_FLAGS.find((flag) =>
    argv.some((arg) => arg === flag || arg.startsWith(`${flag}=`))
  )
}

export function androidFlagOutsideDev(
  flag: string,
  command: string | undefined
): string {
  return `${flag} is only supported on \`extension dev\` (got: ${command || 'no command'}). Run \`extension dev --browser firefox ${flag === '--android-device' ? '--android-device auto' : '--android-device auto --android-package <id>'}\` to work on a device.`
}

// Hands the device target to the launcher, the one layer that needs it.
export function withAndroidTarget<Options, Result>(
  launcher: (options: Options) => Result,
  target: AndroidTarget
): (options: Options) => Result {
  return (options) =>
    launcher({
      ...options,
      androidDevice: target.device,
      ...(target.appPackage ? {androidPackage: target.appPackage} : {})
    })
}
