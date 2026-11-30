const VALID_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/;

const NON_SLUG_PATHS = new Set([
  '',
  'index.html',
  'manifest.json',
  'favicon.ico',
  'sw.js',
  'robots.txt',
  'sitemap.xml'
]);

export interface ParsedInstitutionPath {
  hasSlugAttempt: boolean;
  slug: string | null;
  invalidSlugInput: string | null;
}

export function normalizeInstitutionSlug(rawSlug: string | null | undefined): string | null {
  if (typeof rawSlug !== 'string') return null;
  const cleaned = rawSlug.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!cleaned || NON_SLUG_PATHS.has(cleaned)) return null;
  if (!VALID_SLUG_PATTERN.test(cleaned)) return null;
  return cleaned;
}

export function parseInstitutionPath(pathname: string): ParsedInstitutionPath {
  const cleaned = (pathname || '').trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned || NON_SLUG_PATHS.has(cleaned.toLowerCase())) {
    return {
      hasSlugAttempt: false,
      slug: null,
      invalidSlugInput: null
    };
  }

  // Multi-segment or malformed slug path should surface a clear invalid-slug error
  if (cleaned.includes('/')) {
    return {
      hasSlugAttempt: true,
      slug: null,
      invalidSlugInput: cleaned
    };
  }

  const normalized = normalizeInstitutionSlug(cleaned);
  if (!normalized) {
    return {
      hasSlugAttempt: true,
      slug: null,
      invalidSlugInput: cleaned
    };
  }

  return {
    hasSlugAttempt: true,
    slug: normalized,
    invalidSlugInput: null
  };
}

export function buildInstitutionEntryUrl(slug: string, origin?: string): string {
  const normalized = normalizeInstitutionSlug(slug);
  if (!normalized) return origin || '/';
  return origin ? `${origin.replace(/\/+$/, '')}/${normalized}` : `/${normalized}`;
}
