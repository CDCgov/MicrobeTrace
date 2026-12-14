const fs = require('node:fs');
const path = require('node:path');

// Karma 6.4.4 uses the legacy glob and rimraf APIs. Adapt its calls to the
// patched versions selected in package.json while keeping the Karma runner.
const karmaLib = path.join(path.dirname(require.resolve('karma/package.json')), 'lib');

const patches = {
  'file-list.js': [
    ["const Glob = require('glob').Glob", "const { globSync } = require('glob')"],
    [
      `        const mg = new Glob(pathLib.normalize(pattern), { cwd: '/', follow: true, nodir: true, sync: true })

        const files = mg.found
          .filter((path) => {`,
      `        const matches = globSync(pathLib.normalize(pattern), {
          cwd: '/', follow: true, nodir: true, stat: true, withFileTypes: true,
          windowsPathsNoEscape: process.platform === 'win32'
        })

        const files = matches
          .map((entry) => ({ path: helper.normalizeWinPath(entry.fullpath()), mtime: entry.mtime }))
          .filter(({ path }) => {`,
    ],
    [
      '.map((path) => new File(path, mg.statCache[path].mtime, nocache, type, isBinary))',
      '.map(({ path, mtime }) => new File(path, mtime, nocache, type, isBinary))',
    ],
    ['_.isEmpty(mg.found)', '_.isEmpty(matches)'],
  ],
  'init.js': [
    ["const glob = require('glob')", "const { globSync } = require('glob')"],
    ['glob.sync(pattern)', "globSync(pattern, { windowsPathsNoEscape: process.platform === 'win32' })"],
  ],
  'completion.js': [
    [
      "const glob = require('glob')",
      "const { glob } = require('glob')\nconst { normalizeWinPath } = require('./helper')",
    ],
    [
      `  glob(env.last + '*', { mark: true, nocase: true }, (err, files) => {
    if (err) return console.error(err)

    if (files.length === 1 && files[0].endsWith('/')) {
      sendCompletionFiles({ last: files[0] })
    } else {
      console.log(files.join('\\n'))
    }
  })`,
      `  return glob(env.last + '*', {
    mark: true, nocase: true, windowsPathsNoEscape: process.platform === 'win32',
    dotRelative: normalizeWinPath(env.last).startsWith('./')
  }).then((files) => {
    const paths = files.map(normalizeWinPath).sort((a, b) => a.localeCompare(b, 'en'))
    if (paths.length === 1 && paths[0].endsWith('/')) {
      return sendCompletionFiles({ last: paths[0] })
    }
    console.log(paths.join('\\n'))
  }).catch((err) => console.error(err))`,
    ],
  ],
  'temp_dir.js': [
    ["const rimraf = require('rimraf')", "const { rimraf } = require('rimraf')"],
    ['rimraf(path, done)', 'rimraf(path).then(() => done(), done)'],
  ],
};

const updates = Object.entries(patches).map(([file, replacements]) => {
  const target = path.join(karmaLib, file);
  const original = fs.readFileSync(target, 'utf8');
  let source = original.replace(/\r\n/g, '\n');
  for (const [before, after] of replacements) {
    if (source.includes(after)) {
      continue;
    }
    if (!source.includes(before)) {
      throw new Error(`Unable to apply the Karma dependency patch to ${target}`);
    }
    source = source.replace(before, after);
  }
  if (original.includes('\r\n')) {
    source = source.replace(/\n/g, '\r\n');
  }
  return { target, original, source };
});

for (const { target, original, source } of updates) {
  if (source !== original) {
    fs.writeFileSync(target, source, 'utf8');
  }
}
