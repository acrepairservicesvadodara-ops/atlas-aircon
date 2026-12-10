const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { legacyPosts, originalPost, cleanEditorHtml, archiveRoutes } = require('./legacy-blog.cjs');

const directory = 'src/data/blog-posts';
const reservedSlugs = new Set(Object.values(archiveRoutes));
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const payloadLimit = 3_000_000;
const localAddress = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

class EditorError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function string(value, max, label, required = false) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if ((required && !clean) || clean.length > max) {
    throw new EditorError(400, `${label} ${required ? 'must be 1–' : 'can contain up to '}${max} characters.`);
  }
  return clean;
}

function image(input) {
  const data = input?.data;
  if (typeof data !== 'string' || data.length > 1_400_000 || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    throw new EditorError(400, 'Choose a valid image under 1 MB after resizing.');
  }
  const bytes = Buffer.from(data.slice(23), 'base64');
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') {
    throw new EditorError(400, 'The selected image could not be read.');
  }
  return { data, alt: string(input.alt, 200, 'Image description', true) };
}

function validatePost(input, publishedAt, legacy) {
  const legacyHtml = legacy ? cleanEditorHtml(string(input.legacyHtml, 160000, 'Imported article')) : '';
  if (!Array.isArray(input.blocks) || (!input.blocks.length && !legacyHtml.trim()) || input.blocks.length > 80) {
    throw new EditorError(400, 'Add between 1 and 80 content blocks.');
  }
  const blocks = input.blocks.map((block, index) => {
    if (block?.type === 'image') {
      return { type: 'image', ...image(block), caption: string(block.caption, 240, 'Caption') };
    }
    if (!['h2', 'h3', 'p'].includes(block?.type)) {
      throw new EditorError(400, 'Choose a heading, paragraph, or image for each block.');
    }
    return {
      type: block.type,
      text: string(block.text, block.type === 'p' ? 20000 : 240, `Block ${index + 1}`, true),
      size: [14, 16, 18, 20, 24, 28, 32, 36].includes(block.size) ? block.size : 18,
      font: ['site', 'serif', 'mono'].includes(block.font) ? block.font : 'site',
      align: ['left', 'center', 'right'].includes(block.align) ? block.align : 'left',
      bold: block.bold === true,
      italic: block.italic === true,
    };
  });
  return {
    title: string(input.title, 180, 'Title', true),
    excerpt: string(input.excerpt, 240, 'Summary', true),
    publishedAt,
    cover: input.cover ? image(input.cover) : null,
    blocks,
    ...(legacy ? { legacyHtml } : {}),
  };
}

async function readBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new EditorError(415, 'Send the post as JSON.');
  }
  let input = req.body;
  if (input === undefined) {
    let bytes = 0;
    const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > payloadLimit) throw new EditorError(413, 'This post is too large. Try fewer images.');
      chunks.push(chunk);
    }
    input = Buffer.concat(chunks).toString('utf8');
  }
  try {
    const raw = typeof input === 'string' ? input : JSON.stringify(input);
    if (Buffer.byteLength(raw) > payloadLimit) throw new EditorError(413, 'This post is too large. Try fewer images.');
    const body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch (error) {
    if (error instanceof EditorError) throw error;
    throw new EditorError(400, 'The editor could not read this post.');
  }
}

const localWrites = new Set();
function localStore(root) {
  const folder = path.join(root, directory);
  return {
    async list() {
      return (await fs.readdir(folder)).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5));
    },
    async get(slug) {
      try {
        const data = await fs.readFile(path.join(folder, slug + '.json'), 'utf8');
        return { post: JSON.parse(data), revision: createHash('sha256').update(data).digest('hex') };
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async save(slug, data, revision) {
      if (localWrites.has(slug)) throw new EditorError(409, 'This article is already being saved. Try again.');
      localWrites.add(slug);
      const temporary = path.join(folder, `.${randomUUID()}.tmp`);
      try {
        checkRevision(await this.get(slug), revision);
        if (data === null) {
          await fs.unlink(path.join(folder, slug + '.json'));
          return null;
        }
        await fs.writeFile(temporary, data, { flag: 'wx' });
        await fs.rename(temporary, path.join(folder, slug + '.json'));
        return createHash('sha256').update(data).digest('hex');
      } finally {
        localWrites.delete(slug);
        await fs.rm(temporary, { force: true });
      }
    },
  };
}

function githubStore(env) {
  const { BLOG_GITHUB_REPOSITORY: repo, BLOG_GITHUB_TOKEN: token, BLOG_GITHUB_BRANCH: branch = 'main' } = env;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) {
    throw new EditorError(503, 'Publishing has not been configured for this site.');
  }
  const content = `/repos/${repo}/contents/${directory}`;
  const ref = '?ref=' + encodeURIComponent(branch);
  async function github(endpoint, body, missing = false, method = body ? 'PUT' : 'GET') {
    const response = await fetch('https://api.github.com' + endpoint, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Atlas-Aircon-Blog-Studio',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    if (missing && response.status === 404) return null;
    if (body && [404, 409, 422].includes(response.status)) {
      throw new EditorError(409, 'The article could not be saved. Reopen it before retrying.');
    }
    if (!response.ok) throw new EditorError(502, 'GitHub could not save or load the posts. Check the publishing configuration.');
    return response.json();
  }
  return {
    async list() {
      const files = await github(content + ref);
      return files.filter(file => file.type === 'file' && file.name.endsWith('.json')).map(file => file.name.slice(0, -5));
    },
    async get(slug) {
      const file = await github(`${content}/${slug}.json${ref}`, undefined, true);
      if (!file) return null;
      const blob = file.encoding === 'base64' ? file : await github(`/repos/${repo}/git/blobs/${file.sha}`);
      return { post: JSON.parse(Buffer.from(blob.content, 'base64').toString()), revision: file.sha };
    },
    async save(slug, data, revision, action) {
      const message = `${action} blog post: ${slug}`;
      if (data === null) {
        await github(`${content}/${slug}.json`, { message, branch, sha: revision }, false, 'DELETE');
        return null;
      }
      const result = await github(`${content}/${slug}.json`, {
        message,
        branch,
        content: Buffer.from(data).toString('base64'),
        ...(revision ? { sha: revision } : {}),
      });
      return result.content.sha;
    },
  };
}

function summarize(slug, record) {
  const legacy = legacyPosts.get(slug);
  return {
    slug,
    title: record?.title || legacy?.title || slug,
    status: record?.status || 'published',
    date: record?.publishedAt || legacy?.publishedAt,
    path: legacy?.path || '/blogs/' + slug + '/',
    imported: Boolean(legacy),
  };
}

async function listPosts(store) {
  const files = await store.list();
  const posts = new Map([...legacyPosts.keys()].map(slug => [slug, summarize(slug)]));
  // Only posts created or changed in Studio require reading stored records.
  for (let offset = 0; offset < files.length; offset += 8) {
    await Promise.all(files.slice(offset, offset + 8).map(async slug => {
      if (!slugPattern.test(slug) && !legacyPosts.has(slug)) return;
      const entry = await store.get(slug);
      if (entry?.post.status === 'deleted') posts.delete(slug);
      else if (entry) posts.set(slug, summarize(slug, entry.post));
    }));
  }
  return [...posts.values()].sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

function checkRevision(existing, revision) {
  if ((existing?.revision ?? null) !== (revision ?? null)) {
    throw new EditorError(409, existing && !revision
      ? 'This URL is already in use. Choose another URL or open the published post to edit it.'
      : 'This article has changed since you opened it. Save a draft copy and reopen the published version.');
  }
}

const sessionDuration = 8 * 60 * 60;

function editorCredentials(env) {
  return { username: env.BLOG_EDITOR_USERNAME, password: env.BLOG_EDITOR_PASSWORD };
}

function equal(a, b) {
  const hash = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}

function signSession(expiry, key) {
  return `${expiry}.${createHmac('sha256', key).update('blog-session:' + expiry).digest('base64url')}`;
}

function sessionAuthorized(req, cookieName, key) {
  const cookie = String(req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith(cookieName + '='));
  const token = cookie?.slice(cookieName.length + 1);
  if (!token) return false;
  const expiry = Number(token.split('.')[0]);
  return Number.isSafeInteger(expiry) && expiry > Date.now() && equal(token, signSession(expiry, key));
}

async function handleEditor(req, res, { localRoot, env = process.env, credentials = editorCredentials(env), origin } = {}) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const reply = (status, data) => {
    res.statusCode = status;
    res.end(JSON.stringify(data));
  };

  try {
    const url = new URL(req.url, 'http://localhost');
    const local = Boolean(localRoot);
    const host = req.headers.host || '';
    if (local && (!localAddress.has(req.socket.remoteAddress) || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host))) {
      throw new EditorError(403, 'Open the editor on localhost.');
    }
    const scheme = local ? 'http' : 'https';
    if (req.method === 'POST' && req.headers.origin !== (origin ?? `${scheme}://${host}`)) {
      throw new EditorError(403, 'Open Blog Studio on this site to make changes.');
    }
    const { username, password } = credentials;
    if (!username || !password || password.length < 10) {
      throw new EditorError(503, 'Blog Studio sign-in has not been configured.');
    }
    const cookieName = local ? 'atlas-blog-local-session' : '__Host-atlas-blog-session';
    const cookieAttributes = 'Path=/; HttpOnly; SameSite=Strict' + (local ? '' : '; Secure');
    if (url.searchParams.has('session')) {
      if (req.method !== 'POST') throw new EditorError(405, 'Use POST to change your session.');
      if (url.searchParams.get('session') === 'logout') {
        res.setHeader('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieAttributes}`);
        return reply(200, { ok: true });
      }
      const input = await readBody(req);
      const usernameMatches = equal(String(input.username || ''), username);
      const passwordMatches = equal(String(input.password || ''), password);
      if (!usernameMatches || !passwordMatches) throw new EditorError(401, 'The username or password is incorrect.');
      const token = signSession(Date.now() + sessionDuration * 1000, password);
      res.setHeader('Set-Cookie', `${cookieName}=${token}; Max-Age=${sessionDuration}; ${cookieAttributes}`);
      return reply(200, { ok: true });
    }
    if (!sessionAuthorized(req, cookieName, password)) throw new EditorError(401, 'Sign in to manage blog posts.');

    const slug = url.searchParams.get('slug');
    const legacy = legacyPosts.get(slug);
    if (slug !== null && !legacy && (slug.length > 100 || !slugPattern.test(slug))) {
      throw new EditorError(400, 'Use a URL with lowercase letters, numbers, and single hyphens.');
    }
    const store = localRoot ? localStore(localRoot) : githubStore(env);
    if (req.method === 'GET' && !slug) return reply(200, { posts: await listPosts(store), local });
    if (!['GET', 'POST'].includes(req.method)) throw new EditorError(405, 'Use GET or POST.');
    if (!slug) throw new EditorError(400, 'Enter a URL for the post.');
    const existing = await store.get(slug);
    const previous = existing?.post;
    const path = legacy?.path || '/blogs/' + slug + '/';
    if (previous?.status === 'deleted') throw new EditorError(404, 'This post has been deleted.');
    const currentRevision = existing?.revision ?? (legacy ? 'original' : null);
    const status = previous?.status || 'published';

    if (req.method === 'GET') {
      const post = previous?.title ? previous : legacy && originalPost(legacy);
      if (!post) throw new EditorError(404, 'This post could not be found.');
      return reply(200, { post, summary: summarize(slug, previous), revision: currentRevision });
    }

    const input = await readBody(req);
    if (!legacy && reservedSlugs.has(slug)) throw new EditorError(409, 'This URL belongs to an imported article. Choose a different URL.');
    checkRevision(currentRevision ? { revision: currentRevision } : null, input.revision);
    const action = input.action || 'publish';
    let record;
    switch (action) {
      case 'publish':
        record = {
          ...validatePost(input, previous?.publishedAt || legacy?.publishedAt || new Date().toISOString(), legacy),
          status,
          updatedAt: new Date().toISOString(),
        };
        break;
      case 'hide':
      case 'restore':
      case 'delete':
        if (!currentRevision) throw new EditorError(404, 'This post could not be found.');
        record = action === 'delete'
          ? legacy && { status: 'deleted' }
          : { ...previous, status: action === 'hide' ? 'hidden' : 'published' };
        break;
      default:
        throw new EditorError(400, 'Choose a valid post action.');
    }
    const data = record ? JSON.stringify(record) + '\n' : null;
    const revision = await store.save(slug, data, existing?.revision ?? null, action);
    reply(200, { local, path, revision, summary: action === 'delete' ? null : summarize(slug, record) });
  } catch (error) {
    if (!(error instanceof EditorError)) console.error('Blog editor request failed:', error.name, error.code || '');
    reply(error.status || 500, { error: error.status ? error.message : 'The editor could not complete the request.' });
  }
}

module.exports = { handleEditor };
