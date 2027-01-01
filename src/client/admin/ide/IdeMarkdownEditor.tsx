import { useEffect, useRef, useState, type RefObject } from "react";
import { apiPost, errorMessage } from "../../lib/api";
import {
  CodeBlockIcon,
  EyeIcon,
  HeadingIcon,
  ImageIcon,
  LayoutIcon,
  LinkIcon,
  ListIcon,
  QuoteIcon,
  TableIcon,
  WarningIcon,
} from "../../components/icons";
import { storageGet, storageSet } from "./ideModel";

type ViewMode = "source" | "split" | "preview";

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function IdeMarkdownEditor({
  value,
  onChange,
  textareaRef,
  onInsertRequest,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onInsertRequest: () => void;
  id: string;
}) {
  const [mode, setMode] = useState<ViewMode>(() => storageGet<ViewMode>("editor.mode", "source"));
  const [preview, setPreview] = useState<{ html: string; toc: Array<{ id: string; text: string; level: number }> } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const requestId = useRef(0);
  const lastPreviewedMarkdown = useRef<string | null>(null);

  const changeMode = (next: ViewMode) => {
    setMode(next);
    storageSet("editor.mode", next);
  };

  const debouncedValue = useDebouncedValue(value, 450);
  useEffect(() => {
    if (mode === "source") return;
    // Évite un nouvel appel serveur lorsque le même contenu est simplement
    // réaffiché (bascule partagé ↔ aperçu).
    if (lastPreviewedMarkdown.current === debouncedValue) {
      setPreviewLoading(false);
      return;
    }
    const current = ++requestId.current;
    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError(null);
    const timer = window.setTimeout(() => {
      apiPost<{ html: string; toc: Array<{ id: string; text: string; level: number }> }>(
        "/admin/markdown/preview",
        { markdown: debouncedValue },
        { signal: controller.signal },
      )
        .then((response) => {
          if (current !== requestId.current) return;
          lastPreviewedMarkdown.current = debouncedValue;
          setPreview(response);
        })
        .catch((err) => {
          if (current !== requestId.current) return;
          if ((err as { name?: string } | null)?.name === "AbortError") return;
          setPreviewError(errorMessage(err));
        })
        .finally(() => {
          if (current === requestId.current) setPreviewLoading(false);
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [debouncedValue, mode]);

  const applyEdit = (transform: (selected: string) => { text: string; selectFrom?: number; selectTo?: number }) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const result = transform(selected);
    const next = `${value.slice(0, start)}${result.text}${value.slice(end)}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      if (!textarea) return;
      textarea.focus();
      const from = result.selectFrom !== undefined ? start + result.selectFrom : start + result.text.length;
      const to = result.selectTo !== undefined ? start + result.selectTo : from;
      textarea.setSelectionRange(from, to);
    });
  };

  const wrap = (before: string, after: string, placeholder: string) => {
    applyEdit((selected) => {
      const content = selected || placeholder;
      return {
        text: `${before}${content}${after}`,
        selectFrom: before.length,
        selectTo: before.length + content.length,
      };
    });
  };

  const prefixLine = (prefix: string, placeholder: string) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? value.length;
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const needsNewline = lineStart > 0 && value.slice(lineStart, start).trim().length > 0;
    const insertion = `${needsNewline ? "\n" : ""}${prefix}${placeholder}`;
    onChange(`${value.slice(0, start)}${insertion}${value.slice(start)}`);
    window.requestAnimationFrame(() => {
      if (!textarea) return;
      textarea.focus();
      const pos = start + insertion.length;
      textarea.setSelectionRange(pos, pos);
    });
  };

  const insertBlock = (block: string) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? value.length;
    const before = value.slice(0, start);
    const after = value.slice(end);
    const lead = before.length > 0 && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
    const trail = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
    const text = `${lead}${block}${trail}`;
    onChange(`${before}${text}${after}`);
    window.requestAnimationFrame(() => {
      if (!textarea) return;
      textarea.focus();
      const pos = start + text.length;
      textarea.setSelectionRange(pos, pos);
    });
  };

  const lineCount = value.split("\n").length;

  return (
    <div className="ide-editor">
      <div className="ide-editor-toolbar" role="toolbar" aria-label="Mise en forme Markdown">
        <div className="ide-toolbar-group">
          <button type="button" className="ide-tool-button" title="Titre de niveau 2" onClick={() => prefixLine("## ", "Titre")}>
            <HeadingIcon width={14} height={14} /> H2
          </button>
          <button type="button" className="ide-tool-button" title="Titre de niveau 3" onClick={() => prefixLine("### ", "Sous-titre")}>
            H3
          </button>
          <button type="button" className="ide-tool-button" title="Gras (Ctrl+B dans le texte)" onClick={() => wrap("**", "**", "texte en gras")}>
            <strong>B</strong>
          </button>
          <button type="button" className="ide-tool-button" title="Italique" onClick={() => wrap("*", "*", "texte en italique")}>
            <em>I</em>
          </button>
          <button type="button" className="ide-tool-button" title="Lien" onClick={() => wrap("[", "](https://)", "texte du lien")}>
            <LinkIcon width={14} height={14} />
          </button>
        </div>
        <div className="ide-toolbar-group">
          <button type="button" className="ide-tool-button" title="Liste à puces" onClick={() => prefixLine("- ", "élément")}>
            <ListIcon width={14} height={14} />
          </button>
          <button type="button" className="ide-tool-button" title="Liste numérotée" onClick={() => prefixLine("1. ", "élément")}>
            1.
          </button>
          <button type="button" className="ide-tool-button" title="Citation" onClick={() => prefixLine("> ", "citation")}>
            <QuoteIcon width={14} height={14} />
          </button>
          <button
            type="button"
            className="ide-tool-button"
            title="Tableau"
            onClick={() => insertBlock("| Colonne 1 | Colonne 2 |\n| --- | --- |\n| Cellule | Cellule |")}
          >
            <TableIcon width={14} height={14} />
          </button>
          <button
            type="button"
            className="ide-tool-button"
            title="Bloc de code"
            onClick={() => {
              if (textareaRef.current && textareaRef.current.selectionStart !== textareaRef.current.selectionEnd) {
                wrap("```ts\n", "\n```", "code");
              } else {
                insertBlock("```ts\nconsole.log('Bonjour');\n```");
              }
            }}
          >
            <CodeBlockIcon width={14} height={14} /> Code
          </button>
        </div>
        <div className="ide-toolbar-group">
          <details className="ide-toolbar-dropdown">
            <summary className="ide-tool-button" title="Insérer un bloc spécial (callout)">
              <WarningIcon width={14} height={14} /> Bloc spécial
            </summary>
            <div className="ide-toolbar-menu">
              {(
                [
                  ["info", "Information"],
                  ["tip", "Astuce"],
                  ["warning", "Attention"],
                  ["danger", "Danger"],
                  ["note", "Note"],
                ] as const
              ).map(([type, label]) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => insertBlock(`:::${type} ${label}\nContenu du bloc ${label.toLowerCase()}.\n:::`)}
                >
                  {label}
                </button>
              ))}
            </div>
          </details>
          <button type="button" className="ide-tool-button" title="Insérer un média depuis la bibliothèque" onClick={onInsertRequest}>
            <ImageIcon width={14} height={14} /> Média
          </button>
        </div>
        <div className="ide-toolbar-group ide-toolbar-mode" role="group" aria-label="Mode d'affichage">
          <button
            type="button"
            className={`ide-tool-button${mode === "source" ? " is-active" : ""}`}
            title="Source Markdown uniquement"
            aria-pressed={mode === "source"}
            onClick={() => changeMode("source")}
          >
            Source
          </button>
          <button
            type="button"
            className={`ide-tool-button${mode === "split" ? " is-active" : ""}`}
            title="Source et aperçu côte à côte"
            aria-pressed={mode === "split"}
            onClick={() => changeMode("split")}
          >
            <LayoutIcon width={14} height={14} />
          </button>
          <button
            type="button"
            className={`ide-tool-button${mode === "preview" ? " is-active" : ""}`}
            title="Aperçu rendu uniquement"
            aria-pressed={mode === "preview"}
            onClick={() => changeMode("preview")}
          >
            <EyeIcon width={14} height={14} /> Aperçu
          </button>
        </div>
      </div>

      <div className={`ide-editor-panes mode-${mode}`}>
        {mode !== "preview" && (
          <div className="ide-editor-pane ide-editor-pane-source">
            <div className="ide-pane-label">
              <span>Markdown source</span>
              <span className="small muted">
                {lineCount} ligne(s) · {value.length} caractère(s)
              </span>
            </div>
            <textarea
              id={id}
              ref={textareaRef}
              className="ide-editor-textarea"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              spellCheck={false}
              maxLength={300000}
              placeholder="# Titre&#10;&#10;Rédigez votre contenu en Markdown…"
            />
          </div>
        )}
        {mode !== "source" && (
          <div className="ide-editor-pane ide-editor-pane-preview">
            <div className="ide-pane-label">
              <span>Aperçu rendu (serveur)</span>
              {previewLoading && <span className="small muted">Mise à jour…</span>}
            </div>
            <div className="ide-editor-preview-scroll">
              {previewError && <p className="form-error">{previewError}</p>}
              {preview && (
                <div className="markdown" dangerouslySetInnerHTML={{ __html: preview.html }} />
              )}
              {!preview && !previewError && <p className="muted">Rendu en cours…</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
