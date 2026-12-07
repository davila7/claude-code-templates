import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseArticle, cleanBody, removeAll, resolveArticleUrl, findElement, parseIndex, listItems, localSlug, formatDate,
  articleComponents, typesFromTags, parseMermaidFlow, rewriteDiagrams,
} from '../src/lib/blog.ts';

const BLOG = join(process.cwd(), 'src', 'blog');

const page = (body: string, head = '') => `<!DOCTYPE html><html><head>
<title>My Post</title>
<meta name="description" content="What it is &amp; why.">
<meta property="og:image" content="https://www.aitmpl.com/blog/assets/x.png">
<meta property="article:tag" content="Hooks">
<link rel="canonical" href="https://www.aitmpl.com/blog/my-post/">
<script type="application/ld+json">{"@type":"BlogPosting","headline":"My Post"}</script>
${head}
</head><body><header class="header">chrome</header><main>
<header class="article-header"><div class="container">
<h1 class="article-title">My Post</h1><p class="article-subtitle">Sub</p>
<div class="article-meta-full"><span class="read-time">4 min read</span><div class="article-tags"><span class="tag">Claude Code</span><span class="tag">Hook</span></div></div>
</div></header>
<article class="article-body"><div class="article-content-full">${body}</div><div class="article-nav"><a href="../index.html">Back</a></div></article>
</main><footer class="footer">old footer</footer></body></html>`;

test('parseArticle keeps the published metadata', () => {
  const a = parseArticle(page('<h2>Intro</h2><p>Hi</p>'), 'my-post');
  assert.equal(a.title, 'My Post');
  assert.equal(a.description, 'What it is & why.');
  assert.equal(a.canonical, 'https://www.aitmpl.com/blog/my-post/');
  assert.equal(a.ogImage, 'https://www.aitmpl.com/blog/assets/x.png');
  assert.deepEqual(a.articleTags, ['Hooks']);
  assert.deepEqual(a.tags, ['Claude Code', 'Hook']);
  assert.equal(a.readTime, '4 min read');
  assert.equal(a.subtitle, 'Sub');
  assert.equal(a.jsonLd.length, 1);
  assert.deepEqual(a.headings, [{ id: 'intro', text: 'Intro' }]);
  assert.ok(!a.bodyHtml.includes('old footer'));
  assert.ok(!a.bodyHtml.includes('Back'));
});

test('a flat-file canonical moves to the slash URL the page is served at', () => {
  const src = page('<p>x</p>').replace('https://www.aitmpl.com/blog/my-post/', 'https://www.aitmpl.com/blog/my-post');
  assert.equal(parseArticle(src, 'my-post').canonical, 'https://www.aitmpl.com/blog/my-post/');
});

test('cleanBody drops old chrome, inline styles and scripts', () => {
  const { html, hasMermaid } = cleanBody(`
    <div class="mermaid-diagram" style="background:#1a1a1a"><pre class="mermaid">graph LR; A--&gt;B</pre></div>
    <div class="newsletter-cta middle-newsletter"><div class="newsletter-cta-content"><form action="https://x"><input></form></div></div>
    <script>alert(1)</script>
    <div class="explore-components-banner"><h3>Explore</h3><a href="../../index.html">Browse</a></div>
    <p>After</p>`, '/blog/a/');
  assert.ok(hasMermaid);
  assert.ok(!/style=/.test(html));
  assert.ok(!/newsletter|explore-components|<script|<form/.test(html));
  assert.ok(html.includes('<p>After</p>'));
});

test('cleanBody highlights code and keeps the raw text copyable', () => {
  const { html } = cleanBody('<pre><code class="language-bash">npx claude-code-templates@latest --hook a/b &amp;&amp; echo "&lt;ok&gt;"</code></pre>', '/blog/a/');
  assert.match(html, /class="blog-code" data-lang="bash"/);
  assert.match(html, /<span>Terminal<\/span>/);
  assert.match(html, /blog-code-copy/);
  assert.ok(html.includes('&amp;&amp;'));
  assert.ok(!html.includes('&amp;amp;'));
});

test('cleanBody gives duplicate headings distinct ids', () => {
  const { headings } = cleanBody('<h2>Tips</h2><h2>Tips</h2>', '/blog/a/');
  assert.deepEqual(headings.map((h) => h.id), ['tips', 'tips-2']);
});

test('resolveArticleUrl maps old relative links to site paths', () => {
  assert.equal(resolveArticleUrl('../assets/c.png', '/blog/a/'), '/blog/assets/c.png');
  assert.equal(resolveArticleUrl('../../index.html', '/blog/a/'), '/');
  assert.equal(resolveArticleUrl('../index.html', '/blog/a/'), '/blog/');
  assert.equal(resolveArticleUrl('../../trending.html', '/blog/a/'), '/trending');
  assert.equal(resolveArticleUrl('../neon-complete-template-integration.html', '/blog/a/'), '/blog/neon-complete-template-integration/');
  assert.equal(resolveArticleUrl('https://www.aitmpl.com/component/agents/x/y', '/blog/a/'), '/component/agents/x/y');
  assert.equal(resolveArticleUrl('https://docs.anthropic.com/x', '/blog/a/'), 'https://docs.anthropic.com/x');
  assert.equal(resolveArticleUrl('#install', '/blog/a/'), '#install');
});

test('findElement balances nested tags', () => {
  const s = '<div class="a"><div><div></div></div>x</div><div>y</div>';
  const el = findElement(s, /<div class="a">/);
  assert.ok(el);
  assert.equal(s.slice(el.start, el.end), '<div class="a"><div><div></div></div>x</div>');
});

test('index entries: local slugs, external posts, order', () => {
  const items = listItems(parseIndex({ articles: [
    { id: 'a', title: 'A', description: '', url: 'a/', image: 'assets/a.png', category: 'Hooks', publishDate: '2026-01-01', readTime: '', tags: [], order: 1 },
    { id: 'm', title: 'M', description: '', url: 'https://medium.com/@x/post', image: 'https://miro.medium.com/i.png', category: 'Guides', publishDate: '', readTime: '', tags: [], order: 3 },
    { id: 'n', title: 'N', description: '', url: 'n.html', image: 'assets/n.png', category: 'X', publishDate: '', readTime: '', tags: [], order: 2 },
    { nope: true },
  ] }));
  assert.deepEqual(items.map((i) => i.id), ['m', 'n', 'a']);
  assert.equal(items[0].external, true);
  assert.equal(items[1].href, '/blog/n/');
  assert.equal(items[2].cover, '/blog/assets/a.png');
  assert.equal(localSlug(items[0]), null);
  assert.equal(formatDate('2026-12-01'), 'Dec 1, 2026');
  assert.equal(formatDate(undefined), '');
});

test('every article in src/blog parses, keeps its canonical and has a body', () => {
  const slugs = readdirSync(BLOG, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  assert.ok(slugs.length > 20);
  for (const slug of slugs) {
    const file = join(BLOG, slug, 'index.html');
    assert.ok(existsSync(file), slug);
    const a = parseArticle(readFileSync(file, 'utf-8'), slug);
    assert.ok(a.title, `${slug}: title`);
    assert.ok(a.description, `${slug}: description`);
    assert.match(a.canonical, new RegExp(`/blog/${slug}/$`), `${slug}: canonical`);
    assert.ok(a.bodyHtml.length > 1000, `${slug}: body`);
    assert.ok(!/<script|newsletter-cta|explore-components-banner|mermaid-diagram/.test(a.bodyHtml), `${slug}: leftovers`);
    assert.ok(!/style="(?!--steps:\d+")/.test(a.bodyHtml), `${slug}: inline style`);
  }
});

test('every local entry of blog-articles.json has an article', () => {
  const items = listItems(parseIndex(JSON.parse(readFileSync(join(process.cwd(), 'public', 'blog', 'blog-articles.json'), 'utf-8'))));
  for (const i of items) {
    const slug = localSlug(i);
    if (slug) assert.ok(existsSync(join(BLOG, slug, 'index.html')), `${i.id} -> src/blog/${slug}/index.html`);
  }
});

test('removals repeat until nothing reassembles', () => {
  assert.equal(removeAll('<!-<!-- x -->- y -->z', /<!--[\s\S]*?-->/g), 'z');
  const { html } = cleanBody('<p>a</p><scr<script>x</script>ipt>alert(1)</script><script src="x">', '/blog/a/');
  assert.ok(!/<script/i.test(html), html);
});

test('articleComponents reads the install commands', () => {
  const html = '<pre><code>npx claude-code-templates@latest --mcp database/supabase --hook security/a,security/b --mcp database/supabase</code></pre>';
  assert.deepEqual(articleComponents(html), [
    { type: 'mcps', path: 'database/supabase' },
    { type: 'hooks', path: 'security/a' },
    { type: 'hooks', path: 'security/b' },
  ]);
  assert.deepEqual(articleComponents('<p>no commands</p>'), []);
  assert.ok(typesFromTags(['Hooks', 'Claude Code'], 'Skills').includes('hooks'));
});

test('a mermaid chain becomes an HTML flow; back edges become loop notes', () => {
  const chain = parseMermaidFlow('graph LR\n  A[Plan] --> B[Build]\n  B --> C[Ship]\n  style C fill:#f00');
  assert.ok(chain?.chain);
  assert.deepEqual(chain.ranks.map((r) => r.map((n) => n.label)), [['Plan'], ['Build'], ['Ship']]);
  assert.ok(chain.ranks[2][0].key);
  const loop = parseMermaidFlow('flowchart TD\n  A[Start] --> B{Done?}\n  B -->|No| A\n  B -->|Yes| C[End]');
  assert.ok(loop && !loop.chain);
  assert.ok(loop.ranks.flat().some((n) => n.decision));
  assert.ok(loop.ranks.flat().some((n) => n.loops.length > 0));
  assert.equal(parseMermaidFlow('sequenceDiagram\n  A->>B: hi'), null);
});

test('rewriteDiagrams replaces the old wrapper and keeps the source for copy', () => {
  const html = rewriteDiagrams('<div class="mermaid-diagram"><pre class="mermaid">graph LR; A[One] --&gt; B[Two]</pre></div>');
  assert.match(html, /class="blog-flow"/);
  assert.match(html, /data-mermaid=/);
  assert.ok(!html.includes('mermaid-diagram'));
  const other = rewriteDiagrams('<div class="mermaid-diagram"><pre class="mermaid">sequenceDiagram\n A->>B: x</pre></div>');
  assert.match(other, /mermaid-box/);
  assert.match(other, /<pre class="mermaid">/);
});
