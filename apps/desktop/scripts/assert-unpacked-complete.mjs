/**
 * Fail the pack when the unpacked Electron tree is missing files the app cannot
 * start without (#102013, #169145). A locked file (EBUSY on
 * v8_context_snapshot.bin, AV, indexer) or a truncated Electron zip can leave a
 * torn win-unpacked / linux-unpacked: "Invalid file descriptor to ICU data" from
 * a missing icudtl.dat, empty locales/, or a blank window from a missing
 * renderer bundle. macOS bundles use a framework layout and are not checked here.
 *
 * Mirrors hermes_cli/main_desktop.py::_unpacked_tree_error; keep the lists in sync.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/** Chromium payload beside the product exe — every non-macOS Electron layout. */
export const CHROMIUM_RUNTIME_FILES = ['icudtl.dat', 'resources.pak']

/** Windows-only DLLs Chromium opens at process start; absent in the #169145 Store MSIX. */
export const WIN32_RUNTIME_DLLS = ['ffmpeg.dll', 'libEGL.dll', 'libGLESv2.dll']

const PACKAGED_APP_FILES = ['resources/app.asar', 'resources/app.asar.unpacked/dist/index.html']

/**
 * @param {string} root unpacked Electron directory (win-unpacked, prepared electron/, …)
 * @param {{ platform?: string }} [opts]
 * @returns {string[]}
 */
export function missingChromiumRuntimeFiles(root, opts = {}) {
  const missing = CHROMIUM_RUNTIME_FILES.filter(rel => !fs.existsSync(path.join(root, rel)))
  const locales = path.join(root, 'locales')
  const hasLocale = fs.existsSync(locales) && fs.readdirSync(locales).some(name => name.endsWith('.pak'))
  if (!hasLocale) missing.push('locales/*.pak')
  if ((opts.platform || process.platform) === 'win32') {
    for (const rel of WIN32_RUNTIME_DLLS) {
      if (!fs.existsSync(path.join(root, rel))) missing.push(rel)
    }
  }
  return missing
}

/** @param {string} appOutDir @param {{ platform?: string }} [opts] @returns {string[]} */
export function missingUnpackedFiles(appOutDir, opts = {}) {
  const missing = [
    ...missingChromiumRuntimeFiles(appOutDir, opts),
    ...PACKAGED_APP_FILES.filter(rel => !fs.existsSync(path.join(appOutDir, rel))),
  ]
  return missing
}

/** @param {{ appOutDir: string, electronPlatformName: string }} context @returns {void} */
export function assertUnpackedComplete({ appOutDir, electronPlatformName }) {
  if (electronPlatformName === 'darwin') return
  const missing = missingUnpackedFiles(appOutDir, { platform: electronPlatformName === 'win32' ? 'win32' : electronPlatformName })
  if (missing.length) {
    throw new Error(
      `Unpacked app is incomplete (${appOutDir}); missing: ${missing.join(', ')}. ` +
        'A running Hermes.exe, antivirus, indexer, or a truncated Electron download ' +
        'probably left a torn tree. Close Hermes, clear the packager cache if needed, then pack again.'
    )
  }
}

/**
 * Paths listed inside a 7-Zip archive (`7za l -ba`), normalized to forward slashes.
 * @param {string} archive
 * @param {string} sevenZipBin
 * @returns {string[]}
 */
export function listArchivePaths(archive, sevenZipBin) {
  const listing = execFileSync(sevenZipBin, ['l', '-ba', archive], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return listing
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const parts = line.split(/\s+/)
      return (parts[parts.length - 1] || '').replace(/\\/g, '/')
    })
    .filter(Boolean)
}

/**
 * @param {string[]} names archive entry paths
 * @param {{ platform?: string }} [opts]
 * @returns {string[]}
 */
export function missingChromiumRuntimeInListing(names, opts = {}) {
  const missing = []
  for (const rel of CHROMIUM_RUNTIME_FILES) {
    if (!names.some(name => name === rel || name.endsWith(`/${rel}`))) missing.push(rel)
  }
  if (!names.some(name => /(?:^|\/)locales\/[^/]+\.pak$/i.test(name))) {
    missing.push('locales/*.pak')
  }
  if ((opts.platform || process.platform) === 'win32') {
    for (const rel of WIN32_RUNTIME_DLLS) {
      if (!names.some(name => name === rel || name.endsWith(`/${rel}`))) missing.push(rel)
    }
  }
  return missing
}

/**
 * Refuse a prepared Electron zip or directory that cannot start Chromium (#169145).
 * @param {string} electron path to electron.zip or an unpacked electron/ directory
 * @param {string | null | undefined} [sevenZipBin] required when ``electron`` is a zip
 * @param {{ platform?: string }} [opts]
 * @returns {void}
 */
export function assertElectronRuntimeSource(electron, sevenZipBin, opts = {}) {
  const stat = fs.statSync(electron)
  if (stat.isDirectory()) {
    const missing = missingChromiumRuntimeFiles(electron, opts)
    if (missing.length) {
      throw new Error(`Prepared Electron distribution is incomplete (${electron}); missing: ${missing.join(', ')}`)
    }
    return
  }
  if (!electron.toLowerCase().endsWith('.zip')) {
    throw new Error(`Prepared Electron input must be a zip or directory: ${electron}`)
  }
  if (!sevenZipBin) {
    throw new Error(`Prepared Electron zip requires 7-Zip to verify Chromium runtime files: ${electron}`)
  }
  const missing = missingChromiumRuntimeInListing(listArchivePaths(electron, sevenZipBin), opts)
  if (missing.length) {
    throw new Error(`Prepared Electron archive is incomplete (${electron}); missing: ${missing.join(', ')}`)
  }
}
