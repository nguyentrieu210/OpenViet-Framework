import React, { useEffect, useId, useState } from "react";
import { useWorkbench } from "../WorkbenchContext";
import { panelIdForDocType } from "../registries";
import type { LinkOption, RegisteredDocType } from "../types";

interface LinkInputProps {
  id: string;
  name: string;
  value: string;
  targetDoc?: RegisteredDocType;
  targetName?: string;
  idOnly?: boolean;
  required: boolean;
  readOnly: boolean;
  hasError: boolean;
  describedBy?: string;
  compact?: boolean;
  onChange: (next: string) => void;
}

export function LinkInput({
  id,
  name,
  value,
  targetDoc,
  targetName,
  idOnly,
  required,
  readOnly,
  hasError,
  describedBy,
  compact,
  onChange,
}: LinkInputProps) {
  const { commands, health, authToken, principal, openDocument } =
    useWorkbench();
  const listId = useId();
  const [options, setOptions] = useState<LinkOption[]>([]);
  const [touched, setTouched] = useState(false);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  async function openReference() {
    if (!targetDoc) return;
    if (!value.trim()) {
      commands.execute(panelIdForDocType(targetDoc.app, targetDoc.name));
      return;
    }
    setOpening(true);
    setOpenError("");
    try {
      let option = options.find(
        (item) => (!idOnly && item.value === value) || item.id === value,
      );
      if (!option) {
        const params = new URLSearchParams({ q: value, limit: "20" });
        const res = await fetch(
          "/api/docs/" +
            encodeURIComponent(targetDoc.app) +
            "/" +
            encodeURIComponent(targetDoc.name) +
            "/lookup?" +
            params,
          { headers: { Authorization: "Bearer " + authToken } },
        );
        if (!res.ok) throw new Error("Không tra cứu được bản ghi liên kết.");
        const result = (await res.json()) as LinkOption[];
        option = result.find(
          (item) => (!idOnly && item.value === value) || item.id === value,
        );
      }
      if (!option || !openDocument)
        throw new Error("Chưa tìm được bản ghi liên kết khớp chính xác.");
      openDocument(targetDoc.app, targetDoc.name, option.id);
    } catch (e) {
      setOpenError(String(e));
    } finally {
      setOpening(false);
    }
  }

  const canLookup = Boolean(
    targetDoc &&
      health?.documents_enabled &&
      authToken &&
      principal &&
      !readOnly,
  );

  useEffect(() => {
    if (!canLookup || !targetDoc || !touched) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const qs = new URLSearchParams({ limit: "20" });
      if (value.trim()) {
        qs.set("q", value.trim());
      }
      fetch(
        `/api/docs/${encodeURIComponent(targetDoc.app)}/${encodeURIComponent(targetDoc.name)}/lookup?${qs.toString()}`,
        {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${authToken}` },
        },
      )
        .then((res) => (res.ok ? (res.json() as Promise<LinkOption[]>) : []))
        .then((items) => setOptions(items))
        .catch(() => {
          // Ignore abort / lookup failures silently.
        });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [canLookup, targetDoc, authToken, value, touched]);

  return (
    <div className="link-control-row">
      <input
        id={id}
        name={name}
        type="text"
        list={canLookup ? listId : undefined}
        className={
          compact
            ? hasError
              ? "control child-cell-control is-invalid"
              : "control child-cell-control"
            : hasError
              ? "control is-invalid"
              : "control"
        }
        required={required}
        readOnly={readOnly}
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={hasError || undefined}
        aria-describedby={describedBy}
        placeholder={`Mã ${targetName ?? targetDoc?.name ?? ""}`}
        value={value}
        onFocus={() => setTouched(true)}
        onChange={(ev) => {
          setTouched(true);
          onChange(ev.target.value);
        }}
      />
      {canLookup && (
        <datalist id={listId}>
          {options.map((opt) => (
            <option key={opt.id} value={idOnly ? opt.id : opt.value}>
              {opt.label}
            </option>
          ))}
        </datalist>
      )}
      {targetDoc && (
        <button
          type="button"
          className="link-jump-btn"
          disabled={opening}
          onClick={() => void openReference()}
        >
          {opening
            ? "Đang mở..."
            : value
              ? "Mở bản ghi"
              : "Mở " + targetDoc.label}
        </button>
      )}
      {openError && (
        <span className="field-error" role="alert">
          {openError}
        </span>
      )}
    </div>
  );
}
