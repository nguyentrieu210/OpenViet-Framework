import {useDocumentFetch} from '../WorkbenchContext';
import { CurrencyField,UnitField } from './ReferenceFields';
import { MoneyInput } from './MoneyInput';
import { moneyCurrency } from '../money';
import { optionLabel,widget } from './doctype/presentation';
import { useEffect, useState } from "react";
import { Alert, Button } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import type { AttachmentRecord, FieldMetadata } from "../types";
import {LookupField} from './LookupField';
import { LinkInput } from "./LinkInput";
import { AttachmentPreview } from "./AttachmentPreview";

export interface AttachmentContext {
  app: string;
  doctype: string;
  documentId?: string;
}
interface Props {
  field: FieldMetadata;
  id: string;
  value: string;
  locked: boolean;
  hasError?: boolean;
  describedBy?: string;
  parentApp: string;
  compact?: boolean;
  attachment?: AttachmentContext;
  onChange: (value: string) => void;
}
function AttachmentInput({
  field,
  id,
  value,
  locked,
  attachment,
  onChange,
}: Props) {
  const documentFetch = useDocumentFetch();
  const { authToken } = useWorkbench();
  const [files, setFiles] = useState<AttachmentRecord[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const base = attachment?.documentId
    ? "/api/docs/" +
      encodeURIComponent(attachment.app) +
      "/" +
      encodeURIComponent(attachment.doctype) +
      "/" +
      encodeURIComponent(attachment.documentId) +
      "/attachments"
    : null;
  useEffect(() => {
    if (!base) return;
    const controller = new AbortController();
    void documentFetch(base, {
      headers: { Authorization: "Bearer " + authToken },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("Không tải được danh sách tệp.");
        return res.json() as Promise<AttachmentRecord[]>;
      })
      .then(setFiles)
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      });
    return () => controller.abort();
  }, [base, authToken]);
  async function upload(file: File | undefined) {
    if (!file || !base) return;
    setBusy(true);
    setError("");
    try {
      const res = await documentFetch(base, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + authToken,
          "x-filename": file.name,
          "Content-Type": file.type || "application/octet-stream",
        },
        body: file,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Không tải lên được tệp.");
      const record = body as AttachmentRecord;
      setFiles((prev) => [...prev, record]);
      onChange(record.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="wb-attachment-field">
      {!base ? (
        <p className="field-hint">
          Lưu bản nháp để đính kèm tệp vào trường này.
        </p>
      ) : (
        <>
          <select
            id={id}
            className="control"
            disabled={locked}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">Chưa chọn tệp</option>
            {files
              .filter(
                (f) =>
                  field.field_type !== "image" ||
                  f.content_type?.startsWith("image/"),
              )
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.filename}
                </option>
              ))}
            {value && !files.some((f) => f.id === value) && (
              <option value={value}>Tệp đã liên kết</option>
            )}
          </select>
          {!locked && (
            <label className="wb-file-button">
              {busy ? "Đang tải lên..." : "Chọn tệp"}
              <input
                type="file"
                disabled={busy}
                accept={
                  field.field_type === "image"
                    ? "image/png,image/jpeg,image/webp,image/gif"
                    : undefined
                }
                onChange={(e) => {
                  void upload(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
          )}
          {value && (
            <Button size="mini" onClick={() => setPreview(!preview)}>
              Xem tệp
            </Button>
          )}
          {preview && value && (
            <AttachmentPreview
              id={value}
              token={authToken}
              filename={files.find((f) => f.id === value)?.filename}
              onClose={() => setPreview(false)}
            />
          )}
        </>
      )}
      {error && <Alert type="error" content={error} />}
    </div>
  );
}
export function ScalarFieldControl(props: Props) {
  const {
    field,
    id,
    value,
    locked,
    hasError,
    describedBy,
    parentApp,
    compact,
    onChange,
  } = props;
  const { metadata } = useWorkbench();
  const common = {
    id,
    name: field.name,
    className:
      (compact ? "control child-cell-control" : "control") +
      (hasError ? " is-invalid" : ""),
    required: field.required,
    "aria-label": field.label,
    "aria-invalid": hasError || undefined,
    "aria-describedby": describedBy,
  };
  const component=widget(field);
  if (component.editor==="attachment")
    return <AttachmentInput {...props} />;
  if (component.editor==="link")
    return (
      <LinkInput
        {...common}
        label={field.label}
        value={value}
        targetDoc={
          field.target_doctype
            ? metadata.resolveLinkTarget(parentApp, field.target_doctype)
            : undefined
        }
        key={field.target_doctype}
        idOnly={field.dynamic_link}
        targetName={field.target_doctype}
        readOnly={locked}
        hasError={Boolean(hasError)}
        describedBy={describedBy}
        compact={compact}
        onChange={onChange}
      />
    );
  if (component.editor==="combobox" && (field.options?.length??0)>8)
    return <LookupField id={id} name={field.name} className={common.className}
      value={value} onChange={onChange} label={field.label} placeholder="Tìm và chọn…"
      required={field.required} disabled={locked} invalid={hasError} describedBy={describedBy}
      commitOnly options={(field.options??[]).map(o=>({value:o,label:optionLabel(parentApp,o)}))}/>;
  if (component.editor==="combobox")
    return (
      <select
        {...common}
        disabled={locked}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Chọn…</option>
        {value&&!field.options?.includes(value)&&<option disabled value={value}>{optionLabel(parentApp,value)}</option>}
        {(field.options ?? []).map((o) => (
          <option key={o} value={o}>
            {optionLabel(parentApp,o)}
          </option>
        ))}
      </select>
    );
  if (
    component.editor==="multiline"
  ) {
    let jsonError = "";
    if (value && ["json", "geolocation"].includes(field.field_type)) {
      try {
        const parsed = JSON.parse(value);
        if (!parsed || typeof parsed !== "object")
          jsonError = "Nhập một đối tượng hoặc mảng JSON.";
      } catch {
        jsonError = "JSON chưa hợp lệ.";
      }
    }
    return (
      <div className="wb-structured-field">
        <textarea
          {...common}
          readOnly={locked}
          value={value}
          rows={compact ? 2 : 4}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            field.field_type === "geolocation"
              ? '{"lat": 10.8, "lon": 106.7}'
              : undefined
          }
        />
        {jsonError && (
          <p className="field-error" role="status">
            {jsonError}
          </p>
        )}
        {field.field_type === "rich_text" && (
          <>
            <span className="field-hint">
              Nội dung Markdown. Mã HTML được hiển thị như văn bản.
            </span>
            <details>
              <summary>Xem nội dung</summary>
              <div className="wb-markdown-preview">
                {value.split("\n").map((line, i) => {
                  const heading = /^(#{1,3})\s+(.*)$/.exec(line);
                  if (heading)
                    return (
                      <p key={i} className={"wb-md-h" + heading[1].length}>
                        {heading[2]}
                      </p>
                    );
                  return <p key={i}>{line || "\u00a0"}</p>;
                })}
              </div>
            </details>
          </>
        )}
      </div>
    );
  }
  if(field.field_type==='text' && !locked){
    const refProps={id,name:field.name,label:field.label,className:common.className,required:field.required,
      value,onChange,invalid:hasError,describedBy};
    if(['currency','currency_code'].includes(field.name))return <CurrencyField {...refProps}/>;
    if(['uom','stock_uom','unit_of_measure','unit_of_measurement'].includes(field.name) ||
      /^đơn vị tính$/i.test(field.label))return <UnitField {...refProps}/>;
  }
  const currency=moneyCurrency(field);
  if(currency)return <MoneyInput {...common} currency={currency} value={value} readOnly={locked} onValue={onChange}/>;
  const inputType=component.type??'text';
  return (
    <input
      {...common}
      type={inputType}
      readOnly={locked}
      value={value}
      step={
        field.field_type === "datetime"
          ? "0.001"
          : field.field_type === "time"
            ? "1"
            : undefined
      }
      inputMode={
        field.field_type === "decimal"
          ? "decimal"
          : field.field_type === "integer"
            ? "numeric"
            : undefined
      }
      placeholder={field.field_type === "decimal" ? "0" : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
