import markUrl from '../brand/openviet-ov.svg?url';

export { markUrl };

export function ProductMark() {
  return <img aria-hidden="true" src={markUrl} alt="" width="100%" height="100%" />;
}

// Keep service identifiers, stored preferences and custom tenant names unchanged.
export function displayBrand(name: string) {
  return name.replace(/^OpenViet(?=Cloud|Framework|\s|$)/, 'OpenViệt').replace(/^OpenViệt(Cloud|Framework)/, 'OpenViệt $1');
}

export function BrandName({ name }: { name: string }) {
  const display = displayBrand(name);
  if (!display.startsWith('OpenViệt')) return <>{display}</>;
  const suffix = display.slice('OpenViệt'.length);
  return <span className="ovf-wordmark">Open<b>Việt</b>{suffix === ' Framework'
    ? <> <span className="ovf-wordmark-framework">Framework</span></>
    : suffix}</span>;
}
