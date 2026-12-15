import {useDocumentFetch} from '../WorkbenchContext';
import { useEffect, useState } from "react";
import { Alert, Button, Spin } from "@arco-design/web-react";
import { PdfPreview, TextPreview } from "./CloudPreview";
import { downloadBlob } from "../dataQuery";
export function AttachmentPreview({
  id,
  token,
  filename,
  personal = false,
  onClose,
}: {
  id: string;
  token: string;
  filename?: string;
  personal?: boolean;
  onClose: () => void;
}) {
  const {state,error,image}=useAttachmentPreview(id,token,personal);
  return (
    <section className="wb-attachment-preview" aria-label="Xem trước tệp">
      <div className="panel-actions">
        <strong>{filename || "Tệp đính kèm"}</strong>
        <Button size="small" onClick={onClose}>
          Đóng xem trước
        </Button>
        {state && (
          <Button
            size="small"
            onClick={() => downloadBlob(state.blob, filename || id)}
          >
            Tải xuống
          </Button>
        )}
      </div>
      {error ? (
        <Alert type="error" content={error} />
      ) : !state ? (
        <Spin />
      ) : image ? (
        <img src={state.url} alt={filename || "Ảnh đính kèm"} />
      ) : state.type === "application/pdf" || /\.pdf$/i.test(filename ?? "") ? (
        <PdfPreview key={state.url} blob={state.blob} />
      ) : filename && /\.(txt|csv|tsv|md|json|docx|xlsx)$/i.test(filename) ? (
        <TextPreview key={state.url} blob={state.blob} name={filename}/>
      ) : ["video/mp4","video/webm","video/ogg"].includes(state.type) ? (
        <video controls preload="metadata" src={state.url}/>
      ) : ["audio/mpeg","audio/wav","audio/ogg"].includes(state.type) ? (
        <audio controls preload="metadata" src={state.url}/>
      ) : (
        <p>Định dạng này có thể tải về để xem trong ứng dụng phù hợp.</p>
      )}
    </section>
  );
}

export function useAttachmentPreview(id:string,token:string,personal=false) {
  const documentFetch = useDocumentFetch();
  const [state, setState] = useState<{
    url: string;
    type: string;
    blob: Blob;
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if(!id){setState(null);setError("");return;}
    const controller = new AbortController();
    let url = "";
    setState(null);
    setError("");
    void (async () => {
      try {
        const res = await documentFetch(
          (personal ? "/api/cloud/drive/" : "/api/attachments/") + encodeURIComponent(id) + "/download",
          {
            headers: { Authorization: "Bearer " + token },
            signal: controller.signal, redirect: "error", cache: "no-store",
          },
        );
        if (!res.ok)
          throw new Error("Không tải được tệp (HTTP " + res.status + ").");
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setState({ url, type: blob.type.split(";")[0], blob });
      } catch (e) {
        if (!controller.signal.aborted) setError(String(e));
      }
    })();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, token, personal]);
  const image =
    state &&
    [
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "image/avif",
    ].includes(state.type);
  return {state,error,image};
}
