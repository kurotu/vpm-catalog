// Verifies that every repository added to repositories.txt is displayed on the site
// with at least one package. Usage: node tasks/verify-added-repos.mjs [base ref]
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const reposDir = path.join(root, 'vpm/repos');
const base = process.argv[2] ?? 'origin/master';
const port = 4329;
const origin = `http://localhost:${port}`;

const parseUrls = text => text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
const run = (command, args, env = {}) =>
  execFileSync(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
const pageName = id => /^https?:\/\//.test(id) ? id.replaceAll('://', '_').replaceAll('/', '_') : id;

/** Downloads repositories with the same script as production and returns their IDs. */
const downloadRepos = (urls, workDir) => {
  rmSync(reposDir, { recursive: true, force: true });
  const list = path.join(workDir, 'repos.txt');
  writeFileSync(list, urls.map(url => `${url}\n`).join(''));
  run('bash', ['tasks/download-repos.sh'], { VPM_REPOS_FILE: list });
  return readdirSync(reposDir).map(file => {
    const repo = JSON.parse(readFileSync(path.join(reposDir, file), 'utf8'));
    return repo.id ?? repo.url;
  });
};

const checkRepo = async (page, id) => {
  const response = await page.goto(`${origin}/repositories/${encodeURIComponent(pageName(id))}`);
  if (!response?.ok()) return `repository page returned ${response?.status()}`;
  const links = await page.locator('.card-title a:visible').evaluateAll(
    elements => elements.map(a => ({ href: a.href, name: a.textContent.trim() })));
  if (links.length === 0) return 'no package is listed on the repository page';
  for (const { href, name } of links) {
    const packageResponse = await page.goto(href);
    const heading = page.locator('[data-pagefind-body]').first();
    if (name && packageResponse?.ok() && await heading.isVisible() && (await heading.innerText()).trim()) {
      return undefined;
    }
  }
  return `none of the ${links.length} listed package pages is displayed`;
};

const known = new Set(parseUrls(
  execFileSync('git', ['show', `${base}:repositories.txt`], { cwd: root, encoding: 'utf8' })));
const added = parseUrls(readFileSync(path.join(root, 'repositories.txt'), 'utf8')).filter(url => !known.has(url));
if (added.length === 0) {
  console.log(`No repositories were added since ${base}.`);
  process.exit(0);
}

const workDir = mkdtempSync(path.join(tmpdir(), 'verify-added-repos-'));
const failures = [];
const targets = [];
let server;
let browser;
try {
  // Repositories sharing an ID overwrite each other's page, so compare with the existing ones too.
  const knownIds = new Set(downloadRepos([...known], workDir));
  const addedIds = new Map();
  for (const url of added) {
    const [id] = downloadRepos([url], workDir);
    if (id === undefined) failures.push([url, 'failed to download']);
    else if (knownIds.has(id)) failures.push([url, `ID "${id}" is already used by an existing repository`]);
    else if (addedIds.has(id)) failures.push([url, `ID "${id}" is also used by ${addedIds.get(id)}`]);
    else {
      addedIds.set(id, url);
      targets.push([url, id]);
    }
  }

  downloadRepos(targets.map(([url]) => url), workDir);
  run('bash', ['tasks/download-packages.sh']);
  run('pnpm', ['exec', 'astro', 'build']);

  server = spawn(process.execPath,
    ['node_modules/astro/bin/astro.mjs', 'preview', '--port', String(port)], { cwd: root, stdio: 'ignore' });
  for (let i = 0; ; i++) {
    if (await fetch(origin).then(r => r.ok, () => false)) break;
    if (i >= 60 || server.exitCode !== null) throw new Error('The preview server did not start');
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  browser = await chromium.launch();
  const context = await browser.newContext();
  // Only the built site is under test. Skip analytics and images on other hosts.
  await context.route(url => url.origin !== origin, route => route.abort());
  const page = await context.newPage();
  for (const [url, id] of targets) {
    const reason = await checkRepo(page, id).catch(error => error.message.split('\n')[0]);
    if (reason) failures.push([url, reason]);
  }
} finally {
  await browser?.close();
  server?.kill();
  rmSync(workDir, { recursive: true, force: true });
}

console.log(`\n${added.length - failures.length} of ${added.length} added repositories are displayed with a package.`);
for (const [url, reason] of failures) console.log(`NG ${url}: ${reason}`);
process.exitCode = failures.length > 0 ? 1 : 0;
