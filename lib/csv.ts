// Client-safe CSV export. Generates a downloadable file from rows —
// the real "export prospect list" capability (Pro feature).

export function toCSV(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    let s = v == null ? "" : String(v);
    // Company names are free text on a public register: one starting with "=" or
    // "@" would run as a formula in Excel. Phone numbers ("+44 …") are left alone.
    if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().-]+$/.test(s))) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
}

export function downloadCSV(filename: string, csv: string): void {
  if (typeof document === "undefined") return;
  downloadBlob(filename, new Blob([csv], { type: "text/csv;charset=utf-8;" }));
}

/** Save a file the browser already holds. */
export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
