import type { InboxLink } from './types.js';

/** A vault-relative path with an optional `#heading`: no drive, no root, no scheme, no `..`. */
export function isVaultRelativeLink(link: string): boolean {
  const path = (link.split('#')[0] ?? '').replace(/\\/g, '/');
  if (!path.trim()) return false;
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path) || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return false;
  return !path.split('/').some(segment => segment === '..');
}

/** `path/to/note.md#Heading` → an `obsidian-note` link. */
export function vaultPathToLink(rawLink: string, vaultName: string | null = null): InboxLink {
  const hashIndex = rawLink.indexOf('#');
  const file = hashIndex >= 0 ? rawLink.slice(0, hashIndex) : rawLink;
  const heading = hashIndex >= 0 ? rawLink.slice(hashIndex + 1) || null : null;
  const segments = file.split('/').filter(Boolean);
  const baseName = segments.length > 0 ? segments[segments.length - 1]! : file;
  const label = heading ? `${baseName}#${heading}` : baseName;
  const params: string[] = [];
  if (vaultName) params.push(`vault=${encodeURIComponent(vaultName)}`);
  params.push(`file=${encodeURIComponent(file)}`);
  if (heading) params.push(`heading=${encodeURIComponent(heading)}`);
  return {
    kind: 'obsidian-note',
    label: label.slice(0, 200),
    href: `obsidian://open?${params.join('&')}`,
    vault: vaultName,
    file,
    heading,
  };
}

/** The other way: a note link gives its path (`#heading` kept); any other link gives its `href`. */
export function linkToVaultPath(link: InboxLink): string {
  if (link.kind === 'obsidian-note' && link.file) {
    return link.heading ? `${link.file}#${link.heading}` : link.file;
  }
  return link.href;
}
