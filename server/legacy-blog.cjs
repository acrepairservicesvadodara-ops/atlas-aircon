const sanitizeHtml = require('sanitize-html');
const imported = require('../wp-export/posts.json');
const archiveRoutes = require('../src/data/blog-archive-routes.json');

function text(value) {
  return sanitizeHtml(value || '', { allowedTags: [], allowedAttributes: {} })
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, (entity, key) => {
      if (key.startsWith('#')) {
        const code = key[1].toLowerCase() === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[key] ?? entity;
    })
    .replace(/\s+/g, ' ').trim();
}

const legacyPosts = new Map(imported.map(item => [
  '_legacy-' + item.id,
  {
    item,
    title: text(item.title.rendered),
    excerpt: text(item.excerpt?.rendered).slice(0, 240),
    publishedAt: item.date ? new Date(item.date + '+05:30').toISOString() : '2025-01-01T00:00:00Z',
    path: archiveRoutes[item.id] ? `/blogs/${archiveRoutes[item.id]}/` : new URL(item.link).pathname,
  },
]));

function cleanEditorHtml(raw) {
  return sanitizeHtml(raw, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'iframe', 'details', 'summary', 'sup', 'sub'],
    allowedAttributes: {
      a: ['href', 'title'],
      img: ['src', 'alt', 'width', 'height'],
      iframe: ['src', 'title', 'width', 'height', 'allowfullscreen'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedIframeHostnames: ['www.youtube.com', 'www.google.com', 'maps.google.com', 'player.vimeo.com'],
    nonTextTags: ['style', 'script', 'textarea', 'option', 'button', 'form', 'noscript', 'select', 'svg', 'nav'],
    transformTags: {
      a: (tagName, attributes) => ({
        tagName,
        attribs: { ...attributes, href: (attributes.href || '').replace(/^https?:\/\/(www\.)?atlasaircons\.com(?=\/|$)/i, '') },
      }),
    },
  });
}

function originalPost(legacy) {
  const html = cleanEditorHtml(legacy.item.content.rendered);
  let heading = '';
  const body = html.replace(/<h1>([\s\S]*?)<\/h1>/gi, (_match, inner) => {
    if (heading) return '<h2>' + inner + '</h2>';
    heading = text(inner);
    return '';
  });
  return {
    title: (heading || legacy.title).slice(0, 180),
    excerpt: legacy.excerpt,
    publishedAt: legacy.publishedAt,
    legacyHtml: body,
    cover: null,
    blocks: [],
  };
}

module.exports = { legacyPosts, originalPost, cleanEditorHtml, archiveRoutes };
