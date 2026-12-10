import { element, find, openStudio, readDrafts, request } from './blog-admin-client';
import type { PostSummary } from './blog-posts';

type Row = {
  title: string;
  status: 'draft' | PostSummary['status'];
  date?: string;
  editUrl: string;
  publicUrl?: string;
};

const pageSize = 20;
const dateFormat = new Intl.DateTimeFormat('en-IN', {
  year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata',
});
const statusLabels = { draft: 'Draft', hidden: 'Hidden', published: 'Published' };
const search = find<HTMLInputElement>('post-search');
const filter = find<HTMLSelectElement>('post-filter');
const rows = find('post-rows');
const previous = find<HTMLButtonElement>('previous-page');
const next = find<HTMLButtonElement>('next-page');
let posts: Row[] = [];
let page = 0;

function link(text: string, url: string, openInNewTab = false) {
  const anchor = element('a', text);
  anchor.href = url;
  if (openInNewTab) {
    anchor.target = '_blank';
    anchor.rel = 'noopener';
  }
  return anchor;
}

function postRow(post: Row) {
  const row = element('tr');
  const title = element('th', undefined, 'post-title-cell');
  title.scope = 'row';
  title.append(link(post.title, post.editUrl));

  const status = element('td');
  const badge = element('span', statusLabels[post.status], 'post-status');
  badge.dataset.status = post.status;
  status.append(badge);

  const date = element('td');
  if (post.date) {
    const time = element('time', dateFormat.format(new Date(post.date)));
    time.dateTime = post.date;
    date.append(time);
  } else {
    date.textContent = '—';
  }

  const actions = element('td', undefined, 'post-row-actions');
  const edit = link('Edit', post.editUrl);
  edit.setAttribute('aria-label', 'Edit ' + post.title);
  actions.append(edit);
  if (post.publicUrl && post.status === 'published') actions.append(link('View', post.publicUrl, true));

  row.append(title, status, date, actions);
  return row;
}

function render() {
  const query = search.value.trim().toLowerCase();
  const matches = posts.filter(post => (filter.value === 'all' || filter.value === post.status) &&
    (post.title.toLowerCase().includes(query) || decodeURIComponent(post.publicUrl || '').toLowerCase().includes(query)));
  const offset = page * pageSize;
  rows.replaceChildren(...matches.slice(offset, offset + pageSize).map(postRow));
  if (!matches.length) {
    const message = element('td', 'No blogs match your search.');
    message.colSpan = 4;
    const row = element('tr');
    row.append(message);
    rows.append(row);
  }
  find('post-count').textContent = matches.length
    ? `Showing ${offset + 1}–${Math.min(offset + pageSize, matches.length)} of ${matches.length}`
    : '0 results';
  previous.disabled = page === 0;
  next.disabled = offset + pageSize >= matches.length;
}

function firstPage() {
  page = 0;
  render();
}

find<HTMLFormElement>('post-toolbar').addEventListener('submit', event => event.preventDefault());
search.addEventListener('input', firstPage);
filter.addEventListener('change', firstPage);
previous.addEventListener('click', () => { page--; render(); });
next.addEventListener('click', () => { page++; render(); });

openStudio(async () => {
  const { posts: published } = await request<{ posts: PostSummary[] }>();
  const drafts = await readDrafts().catch(() => []);
  posts = [
    ...drafts.map(draft => ({
      title: draft.title || 'Untitled draft',
      status: 'draft' as const,
      editUrl: '/admin/edit/?draft=' + encodeURIComponent(draft.id),
    })),
    ...published.map(post => ({
      title: post.title,
      status: post.status,
      date: post.date,
      editUrl: '/admin/edit/?post=' + encodeURIComponent(post.slug),
      publicUrl: post.path,
    })),
  ];
  render();
  find('add-blog').hidden = false;
});
