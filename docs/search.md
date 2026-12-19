# Search developer docs

Search guide sections and exact API names, including code examples. Try `setView`, `tr_hub_apply`, `rhythmInput` or `reconnect`.

<form id="sdk-search-form" role="search">
<label for="sdk-search">Search words or an API name</label>
<input id="sdk-search" type="search" autocomplete="off" style="display:block;width:100%;box-sizing:border-box;margin:.5rem 0;padding:.7rem">
<button type="submit">Search</button>
</form>
<p id="sdk-search-status" role="status" aria-live="polite">Enter a search to load the guides.</p>
<ol id="sdk-search-results"></ol>

<script type="module">
const guides = ['index', 'phaser-arena', 'quickstart', 'godot', 'unity', 'python', 'shipping',
  'local-setup', 'web-games', 'integrations', 'input-api', 'connections', 'private-views',
  'custom-controllers', 'feedback', 'recipes', 'testing', 'troubleshooting', 'capabilities',
  'surface-support', 'sdk-reference', 'sdk-relay-host', 'sdk-client', 'sdk-node-host',
  'sdk-node-peer', 'sdk-surface', 'sdk-keyboards', 'sdk-controls', 'sdk-actions',
  'sdk-feedback', 'sdk-protocol', 'sdk-wire', 'sdk-connection', 'protocol', 'agents',
  'connection-quality', 'remote', 'status-codes', 'rally-court', 'games', 'README'];
const input = document.querySelector('#sdk-search');
const status = document.querySelector('#sdk-search-status');
const results = document.querySelector('#sdk-search-results');
const slug = value => value.replace(/<[^>]+>/g, '').replace(/&/g, 'and').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
const plain = value => value.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/[`*#|]/g, '').replace(/\s+/g, ' ').trim();
let loading, generation = 0;
async function load() {
  if (loading) return loading;
  loading = Promise.all(guides.map(async id => {
    const response = await fetch(new URL(id + '.md', location.href));
    if (!response.ok) throw new Error('Guide unavailable: ' + id);
    const lines = [], source = await response.text();
    let inCode = false, rawTag = null;
    for (const line of source.split('\n')) {
      if (/^```/.test(line)) { inCode = !inCode; lines.push(line); continue; }
      if (inCode) { lines.push(line); continue; }
      if (rawTag) { if (line.includes('</' + rawTag + '>')) rawTag = null; continue; }
      const tag = line.match(/^<(style|script)\b/i);
      if (tag) { rawTag = tag[1].toLowerCase(); continue; }
      if (/^<\/?(?:div|a)\b/.test(line)) continue;
      lines.push(line);
    }
    const raw = lines.join('\n');
    const title = raw.match(/^# (.+)$/m)?.[1] || id;
    const sections = [], used = new Map();
    let fence = false, current = { id, title, heading: title, anchor: '', text: '' };
    for (const line of raw.split('\n')) {
      if (/^```/.test(line)) { fence = !fence; continue; }
      const heading = !fence && line.match(/^(#{1,6}) (.+)$/);
      if (heading) {
        const stem = slug(heading[2]), count = used.get(stem) || 0;
        used.set(stem, count + 1);
        if (current.text.trim()) sections.push(current);
        current = { id, title, heading: heading[2], anchor: stem + (count ? '-' + count : ''), text: '' };
      } else current.text += line + '\n';
    }
    if (current.text.trim()) sections.push(current);
    return sections.filter(section => section.heading !== 'Contents')
      .map(section => ({ ...section, text: plain(section.text) }));
  })).then(pages => pages.flat()).catch(error => { loading = null; throw error; });
  return loading;
}
async function search() {
  const run = ++generation, query = input.value.trim().toLowerCase();
  results.replaceChildren();
  if (!query) { status.textContent = 'Enter a search to load the guides.'; return; }
  status.textContent = 'Searching…';
  try {
    const sections = await load();
    if (run !== generation) return;
    const words = query.split(/\s+/), best = new Map();
    for (const section of sections) {
      const title = section.title.toLowerCase(), heading = section.heading.toLowerCase();
      const body = section.text.toLowerCase(), all = title + ' ' + heading + ' ' + body;
      if (!words.every(word => all.includes(word))) continue;
      let score = 0;
      for (const word of words) {
        score += (title.includes(word) ? 20 : 0) + (heading.includes(word) ? 30 : 0);
        score += Math.min(8, body.split(word).length - 1);
        if (body.includes(word + '(')) score += section.id.startsWith('sdk-') ? 32 : 12;
      }
      if (section.id === 'index') score -= 20;
      if (!best.has(section.id) || best.get(section.id).score < score) best.set(section.id, { ...section, score });
    }
    const matches = [...best.values()].sort((a, b) => b.score - a.score).slice(0, 12);
    for (const section of matches) {
      const item = document.createElement('li'), link = document.createElement('a');
      link.href = section.id + '.html' + (section.anchor ? '#' + section.anchor : '');
      link.textContent = section.title + ' — ' + section.heading;
      const snippet = document.createElement('p');
      const at = Math.max(0, section.text.toLowerCase().indexOf(words[0]) - 70);
      snippet.textContent = (at ? '…' : '') + section.text.slice(at, at + 240) + (at + 240 < section.text.length ? '…' : '');
      item.append(link, snippet); results.append(item);
    }
    status.textContent = matches.length ? matches.length + ' matching guides. Best section from each guide shown.'
      : 'No matching guide. Try fewer words or the exact API name.';
  } catch { if (run === generation) status.textContent = 'Could not load all guides. Try again, or browse the links below.'; }
}
document.querySelector('#sdk-search-form').addEventListener('submit', event => { event.preventDefault(); search(); });
let timer;
input.addEventListener('input', () => { clearTimeout(timer); ++generation; timer = setTimeout(search, 180); });
</script>

## Browse instead

- [Start pages](index.md)
- [SDK reference](sdk-reference.md)
- [Engine readiness](integrations.md#engine-readiness)
- [Ship a game](shipping.md)
- [Developer troubleshooting](troubleshooting.md#troubleshooting-for-developers)

The search loads the full Markdown guides from this site's origin. It keeps code names and returns section links. It needs JavaScript; the links above work without it.
