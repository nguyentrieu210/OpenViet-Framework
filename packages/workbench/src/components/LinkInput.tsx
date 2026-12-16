import {useDocumentFetch} from '../WorkbenchContext';
import {LookupField} from './LookupField';
import { useEffect, useState } from "react";
import { useWorkbench } from "../WorkbenchContext";
import { panelIdForDocType } from "../registries";
import type { LinkOption, RegisteredDocType } from "../types";

interface LinkInputProps {
  id: string;
  name: string;
  label?:string;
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
  label,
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
  const documentFetch = useDocumentFetch();
  const { commands, health, authToken, principal, openDocument } =
    useWorkbench();
  const [search,setSearch]=useState<string>();
  const [loading,setLoading]=useState(false);
  const [options, setOptions] = useState<LinkOption[]>([]);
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
        const res = await documentFetch(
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
      principal,
  );

  useEffect(() => {
    if (!canLookup || !targetDoc || (search===undefined&&!value)) return;
    const query=search??value;
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const qs = new URLSearchParams({ limit: "20" });
      if (query.trim()) {
        qs.set("q", query.trim());
      }
      documentFetch(
        `/api/docs/${encodeURIComponent(targetDoc.app)}/${encodeURIComponent(targetDoc.name)}/lookup?${qs.toString()}`,
        {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${authToken}` },
        },
      )
        .then((res) => (res.ok ? (res.json() as Promise<LinkOption[]>) : []))
        .then(items=>{if(!controller.signal.aborted)setOptions(Array.isArray(items)?items:[]);})
        .catch(()=>{if(!controller.signal.aborted)setOptions([]);})
        .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [canLookup, targetDoc, authToken, value, search]);

  return (
    <div className="link-control-row">
      <LookupField id={id} label={label} name={name} required={required} readOnly={readOnly} invalid={hasError}
        className={['control',compact?'child-cell-control':'',hasError?'is-invalid':''].join(' ')}
        describedBy={describedBy} value={value} allowText
        placeholder={`Tìm ${targetDoc?.label ?? targetName ?? 'bản ghi'}…`}
        options={options.map(opt=>({value:idOnly?opt.id:opt.value,label:opt.label||opt.value,
          hint:opt.value!==opt.id && !opt.label?.includes(opt.value)?opt.value:undefined}))}
        loading={loading} onSearch={canLookup?setSearch:undefined}
        onFinish={()=>setSearch(undefined)}
        onChange={next=>{setOpenError('');onChange(next);}}/>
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
