import React from 'react';

export function WorkbookUtcOffset({ value, disabled, onChange }: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return <label>
    Múi giờ của ô Excel chưa có múi giờ
    <input className="control control-inline" type="text" placeholder="+07:00" maxLength={6}
      value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />
  </label>;
}
