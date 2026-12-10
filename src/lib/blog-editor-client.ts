import type { BlogBlock, BlogImage, BlogPost, PostSummary, TextBlock } from './blog-posts';

import { element, find, friendlyError, openStudio, readDrafts, request, writeDraft, type Draft } from './blog-admin-client';
type ImageFields = BlogImage & { caption?: string };
const labels = { h2: 'Heading', h3: 'Subheading', p: 'Paragraph', image: 'Image' };
type PostResult = { local: boolean; path: string; revision: string | null; summary: PostSummary | null };
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function button(label: string, action: () => void) {
  const el = element('button', label, 'studio-button');
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}

function field(label: string, control: HTMLElement) {
  const wrapper = element('label', label);
  wrapper.append(control);
  return wrapper;
}

function textInput(label: string, value: string, max: number, change: (value: string) => void, rows?: number) {
  const control = rows ? element('textarea') : element('input');
  if (rows && control instanceof HTMLTextAreaElement) control.rows = rows;
  control.value = value;
  control.maxLength = max;
  control.addEventListener('input', () => change(control.value));
  return field(label, control);
}

function select(label: string, value: string, options: [string, string][], change: (value: string) => void) {
  const input = element('select');
  input.setAttribute('aria-label', label);
  for (const [key, text] of options) input.add(new Option(text, key, false, key === value));
  input.addEventListener('change', () => change(input.value));
  return field(label, input);
}

function toggle(label: string, checked: boolean, change: (value: boolean) => void) {
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.checked = checked;
  checkbox.addEventListener('change', () => change(checkbox.checked));
  const wrapper = field(label, checkbox);
  wrapper.className = 'format-toggle';
  return wrapper;
}

function newPost(): Draft {
  return { id: crypto.randomUUID(), title: '', slug: '', excerpt: '', revision: null, cover: null, blocks: [] };
}

const form = find<HTMLFormElement>('post-form');
const title = find<HTMLInputElement>('post-title');
const slug = find<HTMLInputElement>('post-slug');
const excerpt = find<HTMLTextAreaElement>('post-excerpt');
const cover = find('cover');
const blocks = find('blocks');
const editorStatus = find('editor-status');
const preview = find('post-preview');
const previewToggle = find<HTMLButtonElement>('preview-toggle');
const publish = find<HTMLButtonElement>('publish');
let post = newPost();
let dirty = false;
let manualSlug = false;
let drafts: Draft[] = [];
let pendingImages = 0;
let publishing = false;

function showStatus(message: string, error = false, path?: string, linkLabel = 'Open article') {
  editorStatus.textContent = message;
  editorStatus.hidden = !message;
  editorStatus.dataset.error = String(error);
  if (path) {
    const link = element('a', linkLabel);
    link.href = path;
    link.target = '_blank';
    link.rel = 'noopener';
    editorStatus.append(' ', link);
  }
  if (error) editorStatus.focus();
}

function changed() {
  dirty = true;
  if (!preview.hidden) renderPreview();
}

function load(draft: Draft, isNew = false) {
  post = structuredClone(draft);
  dirty = false;
  manualSlug = !isNew && Boolean(post.slug);
  title.value = post.title;
  slug.value = post.summary?.imported ? decodeURIComponent(post.summary.path).replace(/^\/|\/$/g, '') : post.slug;
  slug.readOnly = Boolean(post.revision);
  excerpt.value = post.excerpt;
  publish.textContent = post.revision ? 'Save changes' : 'Publish';
  find('post-state').textContent = post.summary?.status === 'hidden' ? 'Hidden post' : post.revision ? 'Published post' : isNew ? 'New post' : 'Draft';
  find('url-prefix').textContent = post.summary?.imported ? '/' : '/blogs/';
  find('post-management').hidden = !post.summary;
  find('visibility').textContent = post.summary?.status === 'hidden' ? 'Restore post' : 'Hide post';
  const view = find<HTMLAnchorElement>('view-post');
  view.hidden = post.summary?.status !== 'published';
  if (post.summary) view.href = post.summary.path;
  find('imported-content').hidden = !post.summary?.imported;
  find('legacy-editor').innerHTML = post.legacyHtml ?? '';
  showStatus('');
  setPreview(false);
  renderCover();
  renderBlocks();
}

async function convertImage(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPG, PNG, or WebP image.');
  }
  if (file.size > 20_000_000) throw new Error('Choose an image smaller than 20 MB.');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = element('canvas');
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not resize the image.');
    for (const factor of [scale, scale * .72, scale * .5]) {
      canvas.width = Math.max(1, Math.round(bitmap.width * factor));
      canvas.height = Math.max(1, Math.round(bitmap.height * factor));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/webp', .8);
      if (data.startsWith('data:image/webp;') && data.length <= 1_400_000) return data;
    }
    throw new Error('This image could not be resized for the blog. Choose a smaller image.');
  } finally {
    bitmap.close();
  }
}

function imageFields(image: ImageFields, redraw: () => void, change: () => void, remove?: () => void) {
  const container = element('div', undefined, 'studio-image-fields');
  if (image.data) {
    const thumbnail = element('img');
    thumbnail.src = image.data;
    thumbnail.alt = image.alt;
    container.append(thumbnail);
  }
  const upload = element('input');
  upload.type = 'file';
  upload.accept = 'image/jpeg,image/png,image/webp';
  upload.addEventListener('change', async () => {
    const file = upload.files?.[0];
    if (!file) return;
    pendingImages++;
    upload.disabled = true;
    try {
      image.data = await convertImage(file);
      change();
      redraw();
    } catch (error) {
      showStatus(friendlyError(error), true);
      upload.value = '';
      upload.disabled = false;
    } finally {
      pendingImages--;
    }
  });
  container.append(field(image.data ? 'Replace image' : 'Upload image (JPG, PNG, WebP)', upload));
  if (image.data) {
    container.append(textInput('Image description (alt text)', image.alt, 200, value => {
      image.alt = value;
      change();
    }));
    if (image.caption !== undefined) container.append(textInput('Caption (optional)', image.caption, 240, value => {
      image.caption = value;
      change();
    }));
    if (remove) container.append(button('Remove cover image', remove));
  }
  return container;
}

function renderCover() {
  const image = post.cover ?? { data: '', alt: '' };
  cover.replaceChildren(imageFields(image, renderCover, () => {
    post.cover = image;
    changed();
  }, () => {
    if (pendingImages) return;
    post.cover = null;
    changed();
    renderCover();
  }));
}

function changeBlockOrder(index: number, offset: number) {
  if (pendingImages) return;
  const [block] = post.blocks.splice(index, 1);
  post.blocks.splice(index + offset, 0, block);
  changed();
  renderBlocks();
  blocks.children[index + offset]?.querySelector('button')?.focus();
}

function formatControls(block: TextBlock) {
  const group = element('div', undefined, 'block-format');
  group.append(
    select('Style', block.type, [['h2', 'Heading'], ['h3', 'Subheading'], ['p', 'Paragraph']], value => {
      block.type = value as TextBlock['type'];
      changed();
      renderBlocks();
    }),
    select('Font', block.font, [['site', 'Site font'], ['serif', 'Georgia'], ['mono', 'Monospace']], value => {
      block.font = value as TextBlock['font'];
      changed();
    }),
    select('Size', String(block.size), [14, 16, 18, 20, 24, 28, 32, 36].map(size => [String(size), size + ' px']), value => {
      block.size = Number(value);
      changed();
    }),
    select('Alignment', block.align, [['left', 'Left'], ['center', 'Center'], ['right', 'Right']], value => {
      block.align = value as TextBlock['align'];
      changed();
    }),
    toggle('Bold', block.bold || block.type !== 'p', value => {
      block.bold = value;
      changed();
    }),
    toggle('Italic', block.italic, value => {
      block.italic = value;
      changed();
    }),
  );
  const bold = group.querySelector('input');
  if (bold && block.type !== 'p') bold.disabled = true;
  return group;
}

function renderBlocks() {
  blocks.replaceChildren();
  post.blocks.forEach((block, index) => {
    const card = element('section', undefined, 'editor-block');
    const header = element('div', undefined, 'block-heading');
    const actions = element('div', undefined, 'studio-actions');
    const up = button('↑', () => changeBlockOrder(index, -1));
    up.setAttribute('aria-label', 'Move ' + labels[block.type].toLowerCase() + ' up');
    up.disabled = index === 0;
    const down = button('↓', () => changeBlockOrder(index, 1));
    down.setAttribute('aria-label', 'Move ' + labels[block.type].toLowerCase() + ' down');
    down.disabled = index === post.blocks.length - 1;
    actions.append(up, down, button('Remove', () => {
      if (pendingImages) return;
      post.blocks.splice(index, 1);
      changed();
      renderBlocks();
    }));
    header.append(element('h4', labels[block.type]), actions);
    card.append(header);
    if (block.type === 'image') {
      card.append(imageFields(block, renderBlocks, changed));
    } else {
      const paragraph = block.type === 'p';
      card.append(
        formatControls(block),
        textInput(paragraph ? 'Paragraph text' : 'Heading text', block.text, paragraph ? 20000 : 240, value => {
          block.text = value;
          changed();
        }, paragraph ? 5 : undefined),
      );
    }
    blocks.append(card);
  });
}

function renderPreview() {
  preview.replaceChildren(element('h2', post.title || 'Untitled post'));
  if (post.excerpt) preview.append(element('p', post.excerpt));
  if (post.cover?.data) {
    const image = element('img', undefined, 'article-cover');
    image.src = post.cover.data;
    image.alt = post.cover.alt;
    preview.append(image);
  }
  if (post.legacyHtml) {
    const imported = element('div', undefined, 'legacy-editor');
    imported.innerHTML = post.legacyHtml;
    preview.append(imported);
  }
  const body = element('div', undefined, 'blog-content');
  for (const block of post.blocks) {
    if (block.type === 'image') {
      if (!block.data) continue;
      const figure = element('figure');
      const image = element('img');
      image.src = block.data;
      image.alt = block.alt;
      figure.append(image);
      if (block.caption) figure.append(element('figcaption', block.caption));
      body.append(figure);
    } else {
      const text = element(block.type, block.text);
      text.dataset.font = block.font;
      text.dataset.align = block.align;
      text.dataset.bold = String(block.bold);
      text.dataset.italic = String(block.italic);
      text.style.setProperty('--block-size', block.size / 16 + 'rem');
      body.append(text);
    }
  }
  preview.append(body);
}

function setPreview(visible: boolean) {
  find('editor-fields').hidden = visible;
  preview.hidden = !visible;
  previewToggle.textContent = visible ? 'Back to editor' : 'Preview';
  if (visible) renderPreview();
}

const route = new URLSearchParams(location.search);
previewToggle.addEventListener('click', () => setPreview(preview.hidden));

openStudio(async () => {
  drafts = await readDrafts().catch(() => []);
  const draftId = route.get('draft');
  const slug = route.get('post');
  if (draftId) {
    const draft = drafts.find(item => item.id === draftId);
    if (!draft) throw new Error('This draft could not be found on this device.');
    // Refresh the visibility label while retaining the draft revision for conflict checks.
    if (draft.revision) {
      const { summary } = await request<{ summary: PostSummary }>(draft.slug);
      draft.summary = summary;
    } else {
      await request();
    }
    load(draft);
  } else if (slug) {
    const { post: article, summary, revision } = await request<{ post: BlogPost; summary: PostSummary; revision: string }>(slug);
    load({ ...article, id: 'published-' + slug, slug, revision, summary });
  } else if (location.pathname.startsWith('/admin/edit')) {
    throw new Error('Choose a blog from All Blogs to edit it.');
  } else {
    await request();
    load(newPost(), true);
  }
});

const legacyEditor = find('legacy-editor');
legacyEditor.addEventListener('focus', () => document.execCommand('defaultParagraphSeparator', false, 'p'));
legacyEditor.addEventListener('input', () => {
  post.legacyHtml = legacyEditor.innerHTML;
  changed();
});
legacyEditor.addEventListener('click', event => {
  if (event.target instanceof Element && event.target.closest('a')) event.preventDefault();
});
legacyEditor.addEventListener('paste', event => {
  event.preventDefault();
  document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') || '');
});
legacyEditor.addEventListener('drop', event => event.preventDefault());
title.addEventListener('input', () => {
  post.title = title.value;
  if (!manualSlug && !post.revision) {
    post.slug = post.title.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100).replace(/-$/, '');
    slug.value = post.slug;
  }
  changed();
});
slug.addEventListener('input', () => {
  manualSlug = Boolean(slug.value);
  post.slug = slug.value;
  changed();
});
excerpt.addEventListener('input', () => {
  post.excerpt = excerpt.value;
  changed();
});

document.querySelectorAll<HTMLButtonElement>('[data-add]').forEach(control => {
  control.addEventListener('click', () => {
    if (pendingImages) return;
    const type = control.dataset.add as BlogBlock['type'];
    if (type === 'image') post.blocks.push({ type, data: '', alt: '', caption: '' });
    else post.blocks.push({
      type, text: '', size: type === 'h2' ? 28 : type === 'h3' ? 24 : 18,
      font: 'site', align: 'left', bold: false, italic: false,
    });
    changed();
    renderBlocks();
    blocks.lastElementChild?.querySelector<HTMLElement>('textarea, input:not([type=checkbox])')?.focus();
  });
});

find('save-draft').addEventListener('click', async () => {
  if (pendingImages || publishing) return showStatus('Wait for the current operation to finish.', true);
  try {
    const saved = structuredClone(post);
    await writeDraft(saved);
    drafts = await readDrafts();
    if (JSON.stringify(post) === JSON.stringify(saved)) dirty = false;
    if (!post.revision) find('post-state').textContent = 'Draft';
      history.replaceState(null, '', '/admin/edit/?draft=' + encodeURIComponent(saved.id));
    showStatus('Draft saved on this device.');
  } catch {
    showStatus('The browser could not save this draft. Check available storage and try again.', true);
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (publishing) return;
  if (pendingImages) return showStatus('Wait for the images to finish processing.', true);
  if (!post.summary?.imported && !slugPattern.test(post.slug)) return showStatus('Use a post URL with lowercase letters, numbers, and single hyphens.', true);
  publishing = true;
  form.inert = true;
  showStatus('Publishing…');
  try {
    const result = await request<PostResult>(post.slug, post);
    const published = structuredClone(post);
    published.revision = result.revision;
    published.summary = result.summary ?? undefined;
    history.replaceState(null, '', '/admin/edit/?post=' + encodeURIComponent(post.slug));
    find('studio-title').textContent = 'Edit Blog';
    document.title = 'Edit Blog | Atlas Aircon Blog Studio';
    await writeDraft(post, true).catch(() => {});
    drafts = await readDrafts().catch(() => []);
    load(published);
    if (result.summary?.status === 'hidden') showStatus('Changes saved. The post is still hidden.');
    else showStatus(result.local ? 'Published to the local site.' : 'Saved to GitHub. The article will be live after the site rebuilds.', false, result.path);
  } catch (error) {
    form.inert = false;
    showStatus(friendlyError(error), true);
  } finally {
    publishing = false;
    form.inert = false;
  }
});

async function managePost(action: 'hide' | 'restore' | 'delete') {
  if (!post.summary || publishing || pendingImages) return;
  if (action === 'delete' && !confirm(`Delete “${post.title}”? This removes the article from the blog and from Blog Studio.`)) return;
  publishing = true;
  form.inert = true;
  showStatus('Saving…');
  try {
    const { local, path, revision, summary } = await request<PostResult>(post.slug, { action, revision: post.revision });
    const relatedDrafts = drafts.filter(draft => draft.slug === post.slug && draft.revision);
    await Promise.all(relatedDrafts.map(async draft => {
      if (action === 'delete') await writeDraft(draft, true);
      else if (draft.revision === post.revision && summary) await writeDraft({ ...draft, revision, summary });
    })).catch(() => {});
    drafts = await readDrafts().catch(() => drafts);
    if (!summary) {
      dirty = false;
      form.hidden = true;
      const notice = element('p', local ? 'Post deleted.' : 'Post deleted. The public site will update after it rebuilds.');
      const link = element('a', 'Return to All Blogs', 'studio-button primary');
      link.href = '/admin/';
      find('workspace').append(notice, link);
      return;
    }
    const wasDirty = dirty;
    load({ ...post, revision, summary });
    dirty = wasDirty;
    const messages = { hide: 'Post hidden.', restore: 'Post restored.', delete: 'Post deleted.' };
    const pending = local ? '' : ' The public site will update after it rebuilds.';
    showStatus(messages[action] + pending, false, action === 'restore' ? path : undefined);
  } catch (error) {
    form.inert = false;
    showStatus(friendlyError(error), true);
  } finally {
    publishing = false;
    form.inert = false;
  }
}

find('visibility').addEventListener('click', () => void managePost(post.summary?.status === 'hidden' ? 'restore' : 'hide'));
find('delete-post').addEventListener('click', () => void managePost('delete'));

window.addEventListener('beforeunload', event => {
  if (dirty || publishing || pendingImages) event.preventDefault();
});
