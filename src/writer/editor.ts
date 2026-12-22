import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, drawSelection, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { codexExtension } from './codex-extension';
import { formatExtension } from './format';
import { searchCount } from './search-count';

const prose = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.6em', fontWeight: '700' },
  { tag: t.heading2, fontSize: '1.35em', fontWeight: '700' },
  { tag: t.heading3, fontSize: '1.15em', fontWeight: '700' },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.quote, color: 'var(--muted)' },
  { tag: t.link, textDecoration: 'underline' },
  { tag: t.monospace, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '0.9em' },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta], color: 'var(--faint)' },
]);

export interface EditorHooks {
  onChange: () => void;
  onOpenEntry: (id: string) => void;
  onSave: () => void;
  onAddEntry: () => void;
  onSelection?: () => void;
  imageUrl?: (image: string) => string;
}

export function editorExtensions(hooks: EditorHooks): Extension[] {
  return [
    history(),
    drawSelection(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    markdown(),
    syntaxHighlighting(prose),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences', 'aria-label': 'Chapter text' }),
    formatExtension(),
    searchCount,
    keymap.of([
      { key: 'Mod-s', preventDefault: true, run: () => { hooks.onSave(); return true; } },
      { key: 'Mod-Shift-e', preventDefault: true, run: () => { hooks.onAddEntry(); return true; } },
      ...defaultKeymap,
      ...historyKeymap,
      ...searchKeymap,
    ]),
    codexExtension(hooks.onOpenEntry, hooks.imageUrl),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) hooks.onChange();
      if (u.selectionSet || u.focusChanged || u.geometryChanged) hooks.onSelection?.();
    }),
  ];
}

export function newState(doc: string, extensions: Extension[]) {
  return EditorState.create({ doc, extensions });
}
