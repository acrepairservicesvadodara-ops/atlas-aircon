import editor from '../../server/blog-editor.cjs';

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const requestHeaders = Object.fromEntries(request.headers);
  requestHeaders.host = url.host;
  const headers = new Headers();
  let statusCode = 200;
  let responseBody;

  await editor.handleEditor({
    url: url.pathname + url.search,
    method: request.method,
    headers: requestHeaders,
    async *[Symbol.asyncIterator]() {
      if (request.body) yield* request.body;
    },
  }, {
    get statusCode() { return statusCode; },
    set statusCode(status) { statusCode = status; },
    setHeader: (name, value) => headers.set(name, value),
    end: value => { responseBody = value; },
  }, {
    env,
    origin: url.origin,
  });

  return new Response(responseBody, { status: statusCode, headers });
}
