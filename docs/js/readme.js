import { elements } from './state.js';

export function appendMarkdownInline(parent, text) {
  const tokenPattern = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenPattern.exec(text))) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    if (match[1]) {
      let url;
      try {
        url = new URL(match[2], window.location.href);
      } catch {
        url = null;
      }
      if (url && ['http:', 'https:'].includes(url.protocol)) {
        const link = document.createElement('a');
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = match[1];
        parent.appendChild(link);
      } else {
        parent.appendChild(document.createTextNode(match[0]));
      }
    } else if (match[3]) {
      const strong = document.createElement('strong');
      strong.textContent = match[3];
      parent.appendChild(strong);
    } else if (match[4]) {
      const emphasis = document.createElement('em');
      emphasis.textContent = match[4];
      parent.appendChild(emphasis);
    } else {
      const code = document.createElement('code');
      code.textContent = match[5];
      parent.appendChild(code);
    }
    lastIndex = tokenPattern.lastIndex;
  }
  parent.appendChild(document.createTextNode(text.slice(lastIndex)));
}

export function renderReadme(markdown, container) {
  const lines = markdown.replace(/\r/g, '').split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const heading = document.createElement(`h${headingMatch[1].length}`);
      appendMarkdownInline(heading, headingMatch[2]);
      container.appendChild(heading);
      index += 1;
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const list = document.createElement('ol');
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        const itemMatch = lines[index].match(/^\s*\d+\.\s+(.+)$/);
        const item = document.createElement('li');
        appendMarkdownInline(item, itemMatch[1]);
        list.appendChild(item);
        index += 1;

        while (index < lines.length) {
          if (/^\s{2,}\S/.test(lines[index])) {
            const continuation = document.createElement('p');
            appendMarkdownInline(continuation, lines[index].trim());
            item.appendChild(continuation);
            index += 1;
            continue;
          }
          if (lines[index].trim()) break;

          let nextContent = index + 1;
          while (nextContent < lines.length && !lines[nextContent].trim()) nextContent += 1;
          if (nextContent < lines.length && /^\s{2,}\S/.test(lines[nextContent])) {
            index = nextContent;
            continue;
          }
          index = nextContent;
          break;
        }
      }
      container.appendChild(list);
      continue;
    }

    const paragraphLines = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim()
      && !/^#{1,6}\s+/.test(lines[index])
      && !/^\s*\d+\.\s+/.test(lines[index])) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    const paragraph = document.createElement('p');
    appendMarkdownInline(paragraph, paragraphLines.join(' '));
    container.appendChild(paragraph);
  }
}

export async function openReadmeModal() {
  if (document.getElementById('readmeModal')) return;
  const overlay = document.createElement('div');
  overlay.id = 'readmeModal';
  overlay.className = 'strategy-modal-overlay';
  overlay.innerHTML = `
    <section class="strategy-modal readme-modal" role="dialog" aria-modal="true" aria-labelledby="readmeModalTitle">
      <header class="strategy-modal-header">
        <div><p class="eyebrow">PROJECT GUIDE</p><h2 id="readmeModalTitle">README</h2></div>
        <button class="btn btn-ghost modal-close" type="button" aria-label="Close README">Close</button>
      </header>
      <article class="readme-content" aria-live="polite">Loading README...</article>
    </section>`;
  const previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.appendChild(overlay);

  const close = () => {
    overlay.remove();
    document.body.style.overflow = previousBodyOverflow;
    elements.openReadme.focus();
  };
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  overlay.querySelector('.modal-close').focus();

  const content = overlay.querySelector('.readme-content');
  try {
    const response = await fetch('https://raw.githubusercontent.com/nitin95/lmu_enduro_strategist/main/README.md', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    const markdown = await response.text();
    content.replaceChildren();
    renderReadme(markdown, content);
  } catch (error) {
    content.textContent = `Unable to load README: ${error.message}`;
  }
}