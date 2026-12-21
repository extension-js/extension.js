import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  adoptedPid,
  browserRows,
  frames,
  readPosixProcesses,
  readWindowsProcesses,
  SETS,
  tornDown
} from '../host-proof-cases.mjs'
import {job, readWorkflow} from '../lib/workflow-yaml.mjs'

test('frames keeps the JSON lines of an output and drops the rest', () => {
  const out =
    'Creating\n{"ok":true,"command":"create"}\n{not json\n  {"ok":false}\n'

  assert.deepEqual(frames(out), [{ok: true, command: 'create'}, {ok: false}])
})

test('a process table is read the same from ps and from PowerShell', () => {
  const posix = readPosixProcesses(
    '  501     1 /sbin/launchd\n 7001   501 /Applications/Firefox.app/Contents/MacOS/firefox -profile /p/dist/x\n'
  )
  const windows = readWindowsProcesses(
    '[{"ProcessId":7001,"ParentProcessId":501,"Name":"firefox.exe","CommandLine":"firefox.exe -profile C:\\\\p\\\\dist\\\\x"},{"ProcessId":4,"ParentProcessId":0,"Name":"System","CommandLine":null}]'
  )

  assert.deepEqual(posix[1], {
    pid: 7001,
    ppid: 501,
    command:
      '/Applications/Firefox.app/Contents/MacOS/firefox -profile /p/dist/x'
  })

  assert.equal(windows[0].command, 'firefox.exe -profile C:\\p\\dist\\x')
  assert.equal(windows[1].command, 'System')
  assert.deepEqual(
    readWindowsProcesses('{"ProcessId":9,"ParentProcessId":1,"Name":"a"}')
      .length,
    1
  )
})

test('only a browser on the project counts as left behind', () => {
  const dir = path.join(path.sep, 'work', 'Case')
  const dist = path.join(dir, 'dist')
  const rows = [
    {
      pid: 1,
      ppid: 0,
      command: `firefox -profile ${dist.toUpperCase()}/profile`
    },
    {pid: 2, ppid: 0, command: `node extension.cjs dev ${dist}`},
    {pid: 3, ppid: 0, command: `node host-proof-cases.mjs ${dist}`},
    {pid: 4, ppid: 0, command: 'firefox -profile /somewhere/else'}
  ]

  assert.deepEqual(
    browserRows(rows, dir).map((row) => row.pid),
    [1]
  )
})

test('the adopted pid is read from the handoff line, and its absence is not one', () => {
  assert.deepEqual(
    adoptedPid(
      '[browser] firefox handed the session to pid 812 (launcher pid 640).'
    ),
    {pid: 812, launcher: 640}
  )

  assert.equal(adoptedPid('Add-on ready for development.'), undefined)
})

test('a session that hands over twice is read at its last handoff', () => {
  assert.deepEqual(
    adoptedPid(
      '[browser] firefox handed the session to pid 812 (launcher pid 640).\n' +
        '[browser] firefox handed the session to pid 990 (launcher pid 640).'
    ),
    {pid: 990, launcher: 640}
  )
})

test('each text of a torn down session is named, a clean one names none', () => {
  assert.deepEqual(
    tornDown('Add-on ready for development. Auto-exit triggered.'),
    []
  )

  assert.deepEqual(
    tornDown(
      'firefox exited (signal unknown) without being asked to. x so it was left running.'
    ),
    ['without being asked to', 'so it was left running']
  )
})

test('the workflow runs every set the script knows, on a host that can prove it', () => {
  const rows = job(readWorkflow('host-proofs.yml'), 'host').strategy.matrix
    .include

  assert.deepEqual(
    [...new Set(rows.map((row) => row.set))].sort(),
    [...SETS].sort()
  )

  for (const set of ['pins', 'cleanup-warning', 'handoff']) {
    const hosts = rows.filter((row) => row.set === set).map((row) => row.os)

    assert.ok(
      hosts.some((os) => os.startsWith('windows')),
      `${set} on Windows`
    )

    assert.ok(
      hosts.some((os) => os.startsWith('macos')),
      `${set} on macOS`
    )
  }

  assert.ok(
    rows
      .filter((row) => row.set === 'create')
      .every((row) => row.os.startsWith('windows'))
  )
})
