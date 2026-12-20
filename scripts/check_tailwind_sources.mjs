#!/usr/bin/env node
// Static lint check (run by `npm run lint`, so CI runs it) that verifies strict
// Tailwind v4 `source(none)` stylesheets declare `@source` directives for every
// transitively imported UI module under src/components/, src/views/, and src/utils/.
//
// Maps:
//  - src/main.js -> src/styles/index.css
//  - each lazy entry in src/components/modalRegistry.js -> its paired stylesheet
//  - each lazy entry in src/views/viewRegistry.js -> its paired stylesheet

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultRootDir = path.resolve(__dirname, '..');

const REGISTRY_ENTRY_RE = /with(?:Modal|View)Styles\(\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)\s*,\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)\s*\)/g;
const SOURCE_DIRECTIVE_RE = /@source\s+['"]([^'"]+)['"]/g;
const FROM_IMPORT_RE = /\b(?:import|export)\s+(?:type\s+)?(?:[\w$*]+(?:\s+as\s+[\w$]+)?|\{[^}]*\})(?:\s*,\s*(?:[\w$*]+(?:\s+as\s+[\w$]+)?|\{[^}]*\}))?\s+from\s*['"]([^'"]+)['"]/g;
const SIDE_EFFECT_IMPORT_RE = /(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/gm;

const UI_CLASS_PATTERNS = [
  /\bclass\s*=\s*['"`]/,
  /\.className\s*\+?=\s*/,
  /\.classList\.(?:add|remove|toggle|replace)\s*\(/,
  /\.setAttribute\s*\(\s*['"]class['"]/,
  /\bclassName\s*:\s*['"`]/,
  /\b(?:label|wrapper|button|card|badge|input|icon)Class\s*:\s*['"`]/
];

/**
 * Strips single-line (//) and block (/* ... *\/) comments in O(N) linear time
 * while preserving exact string length and newline positions.
 */
function stripCommentsPreservingLines(source) {
  const out = [];
  let i = 0;
  const len = source.length;
  let quote = null;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (quote) {
      out.push(ch);
      if (ch === '\\' && i + 1 < len) {
        out.push(next);
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      out.push(' ', ' ');
      i += 2;
      while (i < len && source[i] !== '\n') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          out.push(' ', ' ');
          i += 2;
          break;
        }
        out.push(source[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function toPosix(filePath) {
  return String(filePath || '').replace(/\\/g, '/');
}

export function parseRegistryEntries(registryFilePath) {
  const source = stripCommentsPreservingLines(fs.readFileSync(registryFilePath, 'utf8'));
  const entries = [];
  REGISTRY_ENTRY_RE.lastIndex = 0;
  let match;
  while ((match = REGISTRY_ENTRY_RE.exec(source)) !== null) {
    const dir = path.dirname(registryFilePath);
    entries.push({
      entryPath: path.resolve(dir, match[1]),
      cssPath: path.resolve(dir, match[2])
    });
  }
  return entries;
}

export function parseStylesheetSources(cssFilePath) {
  const source = stripCommentsPreservingLines(fs.readFileSync(cssFilePath, 'utf8'));
  const sources = new Set();
  SOURCE_DIRECTIVE_RE.lastIndex = 0;
  let match;
  while ((match = SOURCE_DIRECTIVE_RE.exec(source)) !== null) {
    sources.add(path.resolve(path.dirname(cssFilePath), match[1]));
  }
  return sources;
}

export function collectStaticImports(filePath) {
  const source = stripCommentsPreservingLines(fs.readFileSync(filePath, 'utf8'));
  const resolvedDeps = new Set();
  const dir = path.dirname(filePath);

  for (const re of [FROM_IMPORT_RE, SIDE_EFFECT_IMPORT_RE]) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(source)) !== null) {
      const specifier = match[1];
      if (!specifier.startsWith('.')) continue;
      const candidate = path.resolve(dir, specifier);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        resolvedDeps.add(candidate);
      }
    }
  }

  return [...resolvedDeps].sort();
}

export function walkTransitiveStaticImports(entryPath, importCache = new Map()) {
  const visited = new Set();
  const stack = [path.resolve(entryPath)];

  while (stack.length > 0) {
    const current = stack.pop();
    if (visited.has(current)) continue;
    visited.add(current);

    let deps = importCache.get(current);
    if (!deps) {
      deps = fs.existsSync(current) ? collectStaticImports(current) : [];
      importCache.set(current, deps);
    }

    for (const dep of deps) {
      if (!visited.has(dep) && (dep.endsWith('.js') || dep.endsWith('.mjs'))) {
        stack.push(dep);
      }
    }
  }

  return [...visited].sort();
}

export function hasUiClasses(source) {
  const stripped = stripCommentsPreservingLines(source);
  return UI_CLASS_PATTERNS.some((pattern) => pattern.test(stripped));
}

function isTrackedUiPath(relPosixPath) {
  return (
    relPosixPath === 'src/main.js' ||
    relPosixPath.startsWith('src/components/') ||
    relPosixPath.startsWith('src/views/') ||
    relPosixPath.startsWith('src/utils/')
  );
}

export function checkTailwindSources(rootDir = defaultRootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const srcDir = path.join(resolvedRoot, 'src');
  const indexCssPath = path.join(srcDir, 'styles', 'index.css');
  const modalRegistryPath = path.join(srcDir, 'components', 'modalRegistry.js');
  const viewRegistryPath = path.join(srcDir, 'views', 'viewRegistry.js');

  const violations = [];
  const mappings = [
    { entryPath: path.join(srcDir, 'main.js'), cssPath: indexCssPath }
  ];

  for (const regPath of [modalRegistryPath, viewRegistryPath]) {
    if (!fs.existsSync(regPath)) {
      violations.push({
        stylesheet: toPosix(path.relative(resolvedRoot, regPath)),
        entry: toPosix(path.relative(resolvedRoot, regPath)),
        missingModule: toPosix(path.relative(resolvedRoot, regPath)),
        suggestedDirective: '',
        reason: 'registry file not found'
      });
      continue;
    }
    const parsed = parseRegistryEntries(regPath);
    if (parsed.length === 0) {
      violations.push({
        stylesheet: toPosix(path.relative(resolvedRoot, regPath)),
        entry: toPosix(path.relative(resolvedRoot, regPath)),
        missingModule: toPosix(path.relative(resolvedRoot, regPath)),
        suggestedDirective: '',
        reason: 'no lazy stylesheet entries parsed from registry'
      });
      continue;
    }
    mappings.push(...parsed);
  }

  const indexSources = fs.existsSync(indexCssPath)
    ? parseStylesheetSources(indexCssPath)
    : new Set();

  const importCache = new Map();
  const uiModuleCache = new Map();

  const isUiModule = (filePath) => {
    if (!uiModuleCache.has(filePath)) {
      const source = fs.readFileSync(filePath, 'utf8');
      uiModuleCache.set(filePath, hasUiClasses(source));
    }
    return uiModuleCache.get(filePath);
  };

  for (const { entryPath, cssPath } of mappings) {
    const relCss = toPosix(path.relative(resolvedRoot, cssPath));
    const relEntry = toPosix(path.relative(resolvedRoot, entryPath));

    if (!fs.existsSync(cssPath)) {
      violations.push({
        stylesheet: relCss,
        entry: relEntry,
        missingModule: relEntry,
        suggestedDirective: '',
        reason: 'paired stylesheet not found'
      });
      continue;
    }

    const isEntryStylesheet = path.resolve(cssPath) === path.resolve(indexCssPath);
    const stylesheetSources = isEntryStylesheet
      ? indexSources
      : parseStylesheetSources(cssPath);

    const transitiveModules = walkTransitiveStaticImports(entryPath, importCache);
    for (const modulePath of transitiveModules) {
      const relModule = toPosix(path.relative(resolvedRoot, modulePath));
      if (!isTrackedUiPath(relModule)) continue;
      if (!isUiModule(modulePath)) continue;

      const coveredByOwnSheet = stylesheetSources.has(modulePath);
      const coveredByGlobalIndex = !isEntryStylesheet && indexSources.has(modulePath);
      if (coveredByOwnSheet || coveredByGlobalIndex) continue;

      const relFromCss = toPosix(path.relative(path.dirname(cssPath), modulePath));
      const directivePath = relFromCss.startsWith('.') ? relFromCss : `./${relFromCss}`;
      violations.push({
        stylesheet: relCss,
        entry: relEntry,
        missingModule: relModule,
        suggestedDirective: `@source '${directivePath}';`,
        reason: `imported transitively by ${relEntry} but missing from ${relCss}`
      });
    }
  }

  return {
    checkedStylesheets: mappings.length,
    violations
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const targetRoot = process.argv[2] ? path.resolve(process.argv[2]) : defaultRootDir;
  const { checkedStylesheets, violations } = checkTailwindSources(targetRoot);
  if (violations.length > 0) {
    console.error(`❌ Found ${violations.length} missing Tailwind @source directive(s) across ${checkedStylesheets} stylesheet(s):`);
    for (const v of violations) {
      const hint = v.suggestedDirective ? ` -> add ${v.suggestedDirective}` : '';
      console.error(`  - ${v.stylesheet}: missing ${v.missingModule} (${v.reason})${hint}`);
    }
    console.error('\nRegister each missing UI module with @source in its owning stylesheet under src/styles/.');
    process.exit(1);
  }
  console.log(`✅ All Tailwind @source directives verified across ${checkedStylesheets} stylesheet(s).`);
}
