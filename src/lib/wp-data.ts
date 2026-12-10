// Shared access to the exported WordPress pages/posts (wp-export/*.json) and restored pages.
// Used by the HTML sitemap page and by the "Related pages" links on every migrated/restored page.
import fs from 'node:fs';
import path from 'node:path';
import { blogPosts, blogRecords, isPublicPost, legacyBlogKey, legacyBlogPath } from './blog-posts';

export interface WpEntry {
  path: string; // e.g. /ac-service-in-mandvi/
  slug: string; // decoded, no slashes
  title: string;
  type: 'page' | 'post';
}

// Permanently removed WooCommerce / booking / plugin system slugs (served 410 Gone via api/gone.js)
export const REMOVED_WP_SLUGS = new Set<string>([
  'abp-bookings',
  'register',
  'my-account',
  'checkout',
  'cart',
  'sitemap-xml',
]);

const decode = (s: string) =>
  s
    .replace(/&#0*38;|&amp;/g, '&')
    .replace(/&#8217;|&#8216;|&#0*39;/g, "'")
    .replace(/&#8220;|&#8221;|&quot;/g, '"')
    .replace(/&#8211;|&#8212;/g, '-')
    .replace(/<[^>]+>/g, '')
    .trim();

let cache: WpEntry[] | null = null;

export function wpEntries(): WpEntry[] {
  if (cache && !import.meta.env.DEV) return cache;
  const dir = path.resolve('wp-export');
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const seen = new Set<string>();
  const out: WpEntry[] = [];
  const records = blogRecords();
  for (const it of [...read('pages.json'), ...read('posts.json')]) {
    const p = new URL(it.link).pathname;
    const slug = decodeURIComponent(p).replace(/^\/|\/$/g, '');
    if (!slug || seen.has(slug) || REMOVED_WP_SLUGS.has(slug)) continue;
    const original = decodeURIComponent(p);
    const postPath = it.type === 'post' ? legacyBlogPath(it.id, original) : original;
    const record = it.type === 'post' ? records.get(legacyBlogKey(it.id)) : undefined;
    if (postPath !== original) {
      // The original URL serves a location page. The imported article has its own blog URL.
      out.push({ path: original, slug, title: decode(it.title.rendered) || slug, type: 'page' });
    }
    seen.add(slug);
    if (!isPublicPost(record)) continue;
    out.push({
      path: postPath,
      slug: postPath === original ? slug : postPath.slice(1, -1),
      title: record?.title || decode(it.title.rendered) || slug,
      type: it.type,
    });
  }

  // Include restored root-level business/equipment/service pages so they are cross-linked and listed on /sitemap/
  const restoredFile = path.resolve('src/data/restored-pages.json');
  if (fs.existsSync(restoredFile)) {
    const restored = JSON.parse(fs.readFileSync(restoredFile, 'utf8'));
    for (const r of restored) {
      if (!r.slug || seen.has(r.slug) || REMOVED_WP_SLUGS.has(r.slug)) continue;
      seen.add(r.slug);
      out.push({
        path: r.path || `/${r.slug}/`,
        slug: r.slug,
        title: r.title,
        type: 'page',
      });
    }
  }

  cache = out.sort((a, b) => a.slug.localeCompare(b.slug));
  return cache;
}

const tokens = (slug: string) => new Set(slug.split('-').filter(Boolean));

const relatedCache = new Map<string, WpEntry[]>();

/**
 * Up to 6 related pages: the previous + next page (alphabetical, same type) so EVERY page
 * is guaranteed at least two inbound links, plus the 4 most similar slugs (shared words).
 */
export function relatedFor(entry: WpEntry): WpEntry[] {
  if (!import.meta.env.DEV && relatedCache.has(entry.slug)) return relatedCache.get(entry.slug)!;
  const same = wpEntries().filter((e) => e.type === entry.type);
  const i = same.findIndex((e) => e.slug === entry.slug);
  const picked: WpEntry[] = [];
  const add = (e?: WpEntry) => e && e.slug !== entry.slug && !picked.includes(e) && picked.push(e);
  if (same.length > 1 && i !== -1) {
    add(same[(i - 1 + same.length) % same.length]);
    add(same[(i + 1) % same.length]);
  }

  const mine = tokens(entry.slug);
  const scored = same
    .filter((e) => e.slug !== entry.slug)
    .map((e, idx) => {
      const t = tokens(e.slug);
      let inter = 0;
      mine.forEach((x) => t.has(x) && inter++);
      return { e, score: inter / (mine.size + t.size - inter), idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx);
  for (const s of scored) {
    if (picked.length >= 6) break;
    add(s.e);
  }
  relatedCache.set(entry.slug, picked);
  return picked;
}
