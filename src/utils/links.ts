import type { UPMPackage } from "./vpm";

type LinkFields = Pick<UPMPackage, 'homepage' | 'repository'> & { url?: string };

/**
 * Return the homepage URL declared by the package.
 */
export const getHomepageUrl = (pkg: LinkFields) => {
  return toWebUrl(pkg.homepage);
}

/**
 * Return the source code URL declared by the package.
 */
export const getSourceUrl = (pkg: LinkFields) => {
  const repository = pkg.repository;
  return normalizeRepositoryUrl(typeof repository === 'object' ? repository?.url : repository);
}

/**
 * Return the GitHub repository which hosts the package zip in its releases.
 * It may be a repository only for distribution, so this is not always the source code.
 */
export const getReleaseRepositoryUrl = (pkg: LinkFields) => {
  const match = pkg.url?.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\//);
  return match ? `https://github.com/${match[1]}/${match[2]}` : undefined;
}

/**
 * Convert the npm style repository value to a URL which can be opened in browsers.
 */
const normalizeRepositoryUrl = (value: unknown) => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const url = value.trim()
    .replace(/^git\+/, '')
    .replace(/^(?:ssh:\/\/)?git@([^:/]+)[:/]/, 'https://$1/')
    .replace(/^git:\/\//, 'https://')
    .replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1')
    .replace(/\.git\/?$/, '');
  return toWebUrl(url);
}

/**
 * Metadata is written by package authors, so accept only http(s) URLs on public hosts.
 */
const toWebUrl = (value: unknown) => {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return undefined;
  }
  const url = new URL(value);
  // Packages forked from Unity can have URLs of Unity's internal servers.
  if (!/^https?:$/.test(url.protocol) || url.hostname.endsWith('.internal.unity3d.com')) {
    return undefined;
  }
  return url.href;
}
