import type { BlogPost, PostSummary } from './blog-posts';

export type Draft = Omit<BlogPost, 'publishedAt'> & { id: string; slug: string; revision: string | null; summary?: PostSummary };

export function find<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

export function element<T extends keyof HTMLElementTagNameMap>(tag: T, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const draftDatabase = new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('atlas-blog-studio', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('drafts', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
void draftDatabase.catch(() => {});

export async function readDrafts() {
  const db = await draftDatabase;
  return new Promise<Draft[]>((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function writeDraft(draft: Draft, remove = false) {
  const db = await draftDatabase;
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('drafts', 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    const store = transaction.objectStore('drafts');
    if (remove) store.delete(draft.id);
    else store.put(draft);
  });
}

class RequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function fetchEditor<T>(query: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/blog-editor/' + query, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new RequestError(response.status, data.error || 'The publishing service could not be reached.');
  return data;
}

export function request<T>(slug = '', body?: object): Promise<T> {
  const query = slug ? '?slug=' + encodeURIComponent(slug) : '';
  return fetchEditor(query, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

export function friendlyError(error: unknown) {
  return error instanceof Error ? error.message : 'The editor could not complete this action.';
}

export function openStudio(load: () => Promise<void>) {
  const login = find<HTMLFormElement>('login');
  const status = find('startup-status');
  const signOut = login.ownerDocument.querySelector<HTMLButtonElement>('#sign-out');
  async function open(credentials?: { username: string; password: string }) {
    try {
      if (credentials) await fetchEditor('?session=login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
      });
      await load();
      status.hidden = true;
      login.hidden = true;
      find('workspace').hidden = false;
      if (signOut) signOut.hidden = false;
    } catch (error) {
      login.hidden = !(error instanceof RequestError && error.status === 401);
      status.textContent = friendlyError(error);
      status.dataset.error = 'true';
      status.hidden = false;
    }
  }
  login.addEventListener('submit', async event => {
    event.preventDefault();
    const username = login.elements.namedItem('username') as HTMLInputElement;
    const password = login.elements.namedItem('password') as HTMLInputElement;
    const credentials = { username: username.value.trim(), password: password.value };
    password.value = '';
    await open(credentials);
  });
  signOut?.addEventListener('click', async () => {
    signOut.disabled = true;
    try {
      await fetchEditor('?session=logout', { method: 'POST' });
      location.href = '/admin/';
    } catch (error) {
      status.hidden = false;
      status.dataset.error = 'true';
      status.textContent = friendlyError(error);
    } finally {
      signOut.disabled = false;
    }
  });
  void open();
}
