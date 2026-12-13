import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  assertElectronRuntimeSource,
  assertUnpackedComplete,
  missingChromiumRuntimeInListing,
  missingUnpackedFiles,
  WIN32_RUNTIME_DLLS,
} from './assert-unpacked-complete.mjs'

const FILES = [
  'icudtl.dat',
  'resources.pak',
  'locales/en-US.pak',
  'resources/app.asar',
  'resources/app.asar.unpacked/dist/index.html',
  ...WIN32_RUNTIME_DLLS,
]
const dirs = []

/** @param {string} [skip] */
async function tree(skip) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'unpacked-'))
  dirs.push(root)
  for (const rel of FILES.filter(f => f !== skip)) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await writeFile(path.join(root, rel), 'x')
  }
  return root
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true })))
})

it('accepts a complete Windows tree', async () => {
  const appOutDir = await tree()
  expect(missingUnpackedFiles(appOutDir, { platform: 'win32' })).toEqual([])
  expect(() => assertUnpackedComplete({ appOutDir, electronPlatformName: 'win32' })).not.toThrow()
})

it.each(FILES)('rejects a Windows tree missing %s', async skip => {
  const appOutDir = await tree(skip)
  expect(() => assertUnpackedComplete({ appOutDir, electronPlatformName: 'win32' })).toThrow(/incomplete/)
})

it('does not judge macOS bundles', async () => {
  const appOutDir = await tree('icudtl.dat')
  expect(() => assertUnpackedComplete({ appOutDir, electronPlatformName: 'darwin' })).not.toThrow()
})

it('linux trees do not require the Windows Chromium DLLs', async () => {
  const appOutDir = await tree()
  for (const rel of WIN32_RUNTIME_DLLS) {
    await rm(path.join(appOutDir, rel), { force: true })
  }
  expect(missingUnpackedFiles(appOutDir, { platform: 'linux' })).toEqual([])
  expect(() => assertUnpackedComplete({ appOutDir, electronPlatformName: 'linux' })).not.toThrow()
})

it('archive listings report the same Chromium gaps the Store MSIX hit (#169145)', () => {
  expect(
    missingChromiumRuntimeInListing(
      ['snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader.dll', 'locales/'],
      { platform: 'win32' }
    )
  ).toEqual(expect.arrayContaining(['icudtl.dat', 'resources.pak', 'locales/*.pak', 'ffmpeg.dll']))
})

it('assertElectronRuntimeSource accepts a complete directory', async () => {
  const root = await tree()
  expect(() => assertElectronRuntimeSource(root, null, { platform: 'win32' })).not.toThrow()
})

it('assertElectronRuntimeSource refuses a directory missing icudtl.dat', async () => {
  const root = await tree('icudtl.dat')
  expect(() => assertElectronRuntimeSource(root, null, { platform: 'win32' })).toThrow(/icudtl\.dat/)
})
