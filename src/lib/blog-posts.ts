import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import routes from '../data/blog-archive-routes.json';

export type BlogImage = { data: string; alt: string };
export type TextBlock = {
  type: 'h2' | 'h3' | 'p';
  text: string;
  size: number;
  font: 'site' | 'serif' | 'mono';
  align: 'left' | 'center' | 'right';
  bold: boolean;
  italic: boolean;
};
export type ImageBlock = BlogImage & { type: 'image'; caption: string };
export type BlogBlock = TextBlock | ImageBlock;
export type PostStatus = 'published' | 'hidden';
export type PostSummary = {
  slug: string;
  title: string;
  status: PostStatus;
  date: string;
  path: string;
  imported: boolean;
};
export type BlogPost = {
  title: string;
  excerpt: string;
  publishedAt: string;
  cover: BlogImage | null;
  blocks: BlogBlock[];
  legacyHtml?: string;
  updatedAt?: string;
};

export const archiveRoutes: Record<number, string> = routes;

type BlogRecord = Partial<BlogPost> & { status?: PostStatus | 'deleted' };
type SavedPost = BlogPost & { slug: string };

export function blogRecords() {
  const directory = path.resolve('src/data/blog-posts');
  return new Map(readdirSync(directory)
    .filter(file => file.endsWith('.json'))
    .map(file => [
      file.slice(0, -5),
      JSON.parse(readFileSync(path.join(directory, file), 'utf8')) as BlogRecord,
    ]));
}

export function legacyBlogKey(id: number) {
  return `_legacy-${id}`;
}

export function legacyBlogPath(id: number, original: string) {
  return archiveRoutes[id] ? `/blogs/${archiveRoutes[id]}/` : original;
}

export function isPublicPost(record?: BlogRecord) {
  return record?.status !== 'hidden' && record?.status !== 'deleted';
}

export function blogPosts({ includeImported = false } = {}): SavedPost[] {
  return [...blogRecords()].flatMap(([slug, record]) => {
    if (!isPublicPost(record) || !record.title || (!includeImported && slug.startsWith('_legacy-'))) return [];
    return [{ ...record as BlogPost, slug }];
  });
}

export function blogImageUrl(slug: string, image: string | number) {
  return `/blog-media/${slug}/${image}.webp`;
}

export function formatBlogDate(date: string) {
  return new Intl.DateTimeFormat('en-IN', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata',
  }).format(new Date(date));
}
