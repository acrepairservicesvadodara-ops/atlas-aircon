# atlas-aircon

## Blog Studio

Set `BLOG_EDITOR_USERNAME` and `BLOG_EDITOR_PASSWORD` in the ignored `.env.local`
file. Use a randomly generated password of at least 24 characters. Run `npm ci`
and `npm run dev`, then sign in at `http://127.0.0.1:4321/admin/`.
Local publishing is available on the loopback interface and writes the post to
`src/data/blog-posts/`. Published posts appear on `/blogs/`, and their URLs are
set on first publication. Existing imported articles keep their original URLs.
Drafts are stored in the browser on the device that saved them.

Use **All Blogs** to search imported articles, Studio posts, and saved drafts.
**Add New Blog** opens a separate editor. Select **Edit** beside an existing
post to change it, hide its public page, or restore it. Deleting a post removes it from
the editor and the public site. Imported article changes are stored as overrides
while the WordPress export stays available as the historical source.

### Live publishing on Vercel

Set these server-side environment variables before deploying the editor:

- `BLOG_EDITOR_USERNAME` and `BLOG_EDITOR_PASSWORD` are the editor's sign-in credentials.
  Use a random password of at least 24 characters.
- `BLOG_GITHUB_REPOSITORY` is the GitHub repository in `owner/repository` format.
- `BLOG_GITHUB_TOKEN` is a fine-grained token with Contents read/write access to
  that repository.
- `BLOG_GITHUB_BRANCH` defaults to `main`. Use the branch connected to the
  production Vercel deployment. It must permit commits from the token owner.

The editor commits published content to that branch. Vercel's Git integration
then rebuilds the public site. The editor can reopen posts created in Studio
while a rebuild is pending. Only set publishing credentials in environments
where you want editors to commit to the configured branch.

### Cloudflare Pages

Import the GitHub repository into a Pages project and select the `main` branch.
Use `npm run build:cloudflare` as the build command and `dist` as the output
directory. Use Node.js 22 for the build. The checked-in Wrangler configuration
enables Node compatibility for the Blog Studio Pages Function.

The checked-in configuration provides the non-secret editor username and GitHub
repository. If you use another repository or username, update `wrangler.jsonc`.
In **Settings → Variables and Secrets**, set `BLOG_EDITOR_PASSWORD` and
`BLOG_GITHUB_TOKEN` as production secrets. Give the token Contents read/write
permission on the repository connected to Pages. A published edit commits to
GitHub and Pages rebuilds the public site when Git deployments are enabled.

The Pages build carries over the site's redirects and static security headers.
Missing pages use the Pages 404 page. Vercel's legacy HTTP 410 rules are specific
to the Vercel deployment.
