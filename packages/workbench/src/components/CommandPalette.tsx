import {moduleAllowsDocument} from '../moduleSettings';
import {useDocumentFetch} from '../WorkbenchContext';
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CommandRegistry, WorkbenchCommand } from "../registries";
import { isStudioCommand } from "../preferences";
import { useWorkbench } from "../WorkbenchContext";
import { responseJson } from "../dataQuery";

interface DocumentSearchResult {
  app: string;
  doctype: string;
  id: string;
  doc_no?: string;
  title: string;
}
interface DocumentSearchResponse {
  items: DocumentSearchResult[];
  has_more: boolean;
  complete: boolean;
  scanned_doctypes: number;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: CommandRegistry;
  studioMode?: boolean;
}

export function CommandPalette({
  open,
  onClose,
  commands,
  studioMode = false,
}: CommandPaletteProps) {
  const documentFetch = useDocumentFetch();
  const { authToken, principal, openDocument,moduleSettings,workspaceApp,queryMap } = useWorkbench();
  const gis = workspaceApp==='openviet_gis' || !!queryMap;
  const revision = React.useSyncExternalStore(commands.subscribe,commands.snapshot);
  const [documents, setDocuments] = useState<DocumentSearchResponse | null>(
    null,
  );
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();
  const listboxId = useId();

  const [query, setQuery] = useState("");
  const [cursorIndex, setSelectedIndex] = useState(0);

  const commandResults = useMemo(
    () => !open ? [] :
      commands
        .search(query)
        .filter((cmd) => studioMode || !isStudioCommand(cmd.id)),
    [commands, open, query, studioMode, revision],
  );
  const results = useMemo<WorkbenchCommand[]>(
    () => [
      ...commandResults,
      ...(gis ? [] : documents?.items ?? []).filter(doc=>moduleAllowsDocument(moduleSettings,doc.app,doc.doctype)).map((doc) => ({
        id: `document:${doc.app}:${doc.doctype}:${doc.id}`,
        title: doc.title || doc.doc_no || doc.id,
        subtitle: [doc.app, doc.doctype, doc.doc_no]
          .filter(Boolean)
          .join(" · "),
        group: "Chứng từ",
        keywords: [],
        run: () => openDocument?.(doc.app, doc.doctype, doc.id),
      })),
    ],
    [commandResults, gis, documents, openDocument,moduleSettings],
  );

  useEffect(() => {
    setDocuments(null);
    setSearchError("");
    const needle = query.trim();
    if (
      gis || !open ||
      !authToken ||
      !principal ||
      !openDocument ||
      needle.length < 2
    ) {
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      void documentFetch(
        "/api/search?" +
          new URLSearchParams({ q: needle.slice(0, 200), limit: "20" }),
        {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        },
      )
        .then((res) => responseJson<DocumentSearchResponse>(res))
        .then((response) => {
          if (!controller.signal.aborted) setDocuments(response);
        })
        .catch((error) => {
          if (!controller.signal.aborted) setSearchError(String(error));
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [gis, query, open, authToken, principal, openDocument,documentFetch]);

  // A narrowing filter or a registry refresh can remove the hovered row before Enter.
  const selectedIndex=cursorIndex<results.length?cursorIndex:0;
  useEffect(() => {
    if (cursorIndex >= results.length) setSelectedIndex(0);
  }, [results.length, cursorIndex]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, open]);

  useEffect(()=>{
    if(open)document.getElementById(listboxId+'-opt-'+selectedIndex)?.scrollIntoView({block:'nearest'});
  },[open,selectedIndex,listboxId,query]);

  // Synchronize native modal <dialog> with open prop via showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      if (!dialog.open) {
        dialog.showModal();
      }
      inputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Light-dismiss fallback for browsers without <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  function runCommand(cmd: WorkbenchCommand) {
    dialogRef.current?.close();
    onClose();
    cmd.run();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      // Search inputs consume Escape to clear their value in some browsers.
      // Close the palette consistently instead of leaving the shell modal/inert.
      e.preventDefault();
      e.stopPropagation();
      dialogRef.current?.close();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((idx) => (idx + 1) % results.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) {
        setSelectedIndex((idx) => (idx - 1 + results.length) % results.length);
      }
    } else if (e.key === "Enter") {
      const active = results[selectedIndex];
      if (active) {
        e.preventDefault();
        runCommand(active);
      }
    }
  }

  const activeOptionId = results[selectedIndex]
    ? `${listboxId}-opt-${selectedIndex}`
    : undefined;

  return (
    <dialog
      ref={dialogRef}
      className="command-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        // A previous close event may arrive after Ctrl+K has reopened it.
        if (dialogRef.current?.open) return;
        if (dialogRef.current) {
          dialogRef.current.returnValue = "";
        }
        onClose();
      }}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="command-dialog-header">
        <h1 id={titleId} className="command-dialog-title">
          {gis?'Bảng lệnh GIS':'Bảng lệnh Workbench'}
        </h1>
        <button
          type="button"
          className="command-close-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="Đóng bảng lệnh"
        >
          Đóng (Esc)
        </button>
      </div>

      <search className="command-search-wrap">
        <label htmlFor={`${listboxId}-input`} className="visually-hidden">
          {gis?'Tìm lệnh, lớp, đối tượng hoặc tọa độ':'Tìm DocType, lệnh hoặc chứng từ'}
        </label>
        <input
          ref={inputRef}
          id={`${listboxId}-input`}
          type="search"
          className="command-search-input"
          value={query}
          onChange={(e) => {setSelectedIndex(0);setQuery(e.target.value)}}
          onKeyDown={handleKeyDown}
          placeholder={gis?'Tìm lệnh, lớp, đối tượng hoặc nhập xy: 108.5, 11.7':'Nhập tên DocType, lệnh hoặc tìm chứng từ (từ 2 ký tự)...'}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
        />
      </search>

      <div className="command-search-status" role="status" aria-live="polite">
        {gis && <span>Tìm trong các lớp đã tải · Dùng lớp:, đối tượng: hoặc xy: kinh độ, vĩ độ</span>}
        {searching && <span>Đang tìm chứng từ được phép truy cập…</span>}
        {searchError && <span>Không tìm được chứng từ: {searchError}</span>}
        {!searching && documents?.has_more && (
          <span>Còn kết quả khác. Nhập cụ thể hơn để thu hẹp tìm kiếm.</span>
        )}
        {!searching && documents && !documents.complete && (
          <span>
            {" "}
            Đã tìm trong {documents.scanned_doctypes} DocType; dùng bộ lọc tại
            từng danh sách để mở rộng phạm vi.
          </span>
        )}
      </div>
      <ul
        id={listboxId}
        role="listbox"
        aria-label="Danh sách lệnh"
        className="command-list"
      >
        {results.length === 0 ? (
          <li className="command-empty">
            {gis?'Không có kết quả trong phạm vi hiện tại.':'Không tìm thấy lệnh, DocType hoặc chứng từ phù hợp.'}
          </li>
        ) : (
          results.map((cmd, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <li
                key={cmd.id}
                id={`${listboxId}-opt-${idx}`}
                role="option" data-command={cmd.id}
                aria-selected={isSelected}
                className={
                  isSelected ? "command-item is-active" : "command-item"
                }
                onMouseMove={() => {if(idx!==selectedIndex)setSelectedIndex(idx)}}
                onClick={() => runCommand(cmd)}
              >
                <div className="command-item-main">
                  <span className="command-item-title">{cmd.title}</span>
                  {cmd.subtitle && (
                    <span className="command-item-subtitle">
                      {cmd.subtitle}
                    </span>
                  )}
                </div>
                <span className="command-item-meta">
                  <span className="command-group-pill">{cmd.group}</span>
                  {cmd.shortcut && <kbd className="kbd">{cmd.shortcut}</kbd>}
                </span>
              </li>
            );
          })
        )}
      </ul>

      <div className="command-dialog-footer">
        <span>
          <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> chọn ·{" "}
          <kbd className="kbd">Enter</kbd> mở · <kbd className="kbd">Esc</kbd>{" "}
          đóng
        </span>
        <span>
          {commandResults.length} lệnh · {documents?.items.length ?? 0} chứng từ
        </span>
      </div>
    </dialog>
  );
}
