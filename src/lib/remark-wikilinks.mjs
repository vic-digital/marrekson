import { wikiToHtml } from './links.mjs';

const PATTERN = /\[\[[^\]]+\]\]/;

// Replaces [[wiki links]] in Markdown text with links to codex entries.
export default function remarkWikiLinks() {
  const walk = (node) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child) => {
      if (child.type === 'text' && PATTERN.test(child.value)) {
        return [{ type: 'html', value: wikiToHtml(child.value) }];
      }
      if (child.type !== 'code' && child.type !== 'inlineCode') walk(child);
      return [child];
    });
  };
  return (tree) => walk(tree);
}
