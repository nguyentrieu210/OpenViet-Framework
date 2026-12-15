import qrcode from 'qrcode-generator';
import {useMemo} from 'react';
import {projectLink} from './projectLink';
import type {GisScope} from './api';
export default function ServiceQR({scope}:{scope:GisScope}){
  const href=location.origin+projectLink(scope);
  const src=useMemo(()=>{
    const qr=qrcode(0,'M');qr.addData(href,'Byte');qr.make();
    return qr.createDataURL(4,16);
  },[href]);
  return <details><summary>Mã QR mở dự án</summary>
    <p>Người quét cần đăng nhập và có quyền. QR chỉ chứa liên kết dự án.</p>
    <img alt="QR dự án GIS" src={src}/>
    <a download="OpenViet-GIS.gif" href={src}>Tải mã QR</a>
  </details>;
}
