import { ConferenceRoom, Meeting } from '../models/meeting.model';
import {
  IST_OFFSET,
  IST_TIMEZONE,
  formatIstDateKey,
  formatIstTime12,
} from './availability.util';

export interface MeetingExportFilters {
  roomFilter: string;
  statusFilter: string;
  dateFilter: string;
  timezone?: string;
  timezoneOffset?: string;
  timezoneLabel?: string;
  filePrefix?: string;
}

const EXCEL_COLUMN_WIDTHS = [22, 28, 15, 16, 16, 20, 20, 14, 30, 40] as const;

function buildExcelHeaders(tzLabel: string): string[] {
  return [
    'Room',
    'Project Name',
    `Date (${tzLabel})`,
    `From Time (${tzLabel})`,
    `To Time (${tzLabel})`,
    'Meeting Lead',
    'Requested By',
    'Status',
    'Rejection Reason',
    'Description',
  ];
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
  const cleaned = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeCellFormula(value: string): string {
  const trimmed = value ?? '';
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

function formatDisplayDate(isoStr: string, timezone: string): string {
  const key = formatIstDateKey(isoStr, timezone);
  if (!key) return '';
  const [yyyy, mm, dd] = key.split('-');
  return `${dd}-${mm}-${yyyy}`;
}

function colLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function buildInlineCell(ref: string, value: string, styleIndex: number): string {
  const safe = escapeXml(sanitizeCellFormula(value));
  return `<c r="${ref}" t="inlineStr" s="${styleIndex}"><is><t xml:space="preserve">${safe}</t></is></c>`;
}

function buildWorksheetXml(
  meetings: readonly Meeting[],
  rooms: readonly ConferenceRoom[],
  filters?: MeetingExportFilters
): string {
  const tz = filters?.timezone || IST_TIMEZONE;
  const offset = filters?.timezoneOffset || IST_OFFSET;
  const tzLabel = filters?.timezoneLabel || 'IST';
  const headers = buildExcelHeaders(tzLabel);

  const colsXml = EXCEL_COLUMN_WIDTHS.map(
    (width, idx) =>
      `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`
  ).join('');

  const rowsXml: string[] = [];

  // Row 1: Filter summary banner
  const filterSummary = [
    `Room: ${filters?.roomFilter && filters.roomFilter !== 'ALL' ? (rooms.find((r) => r.id === filters.roomFilter)?.name ?? filters.roomFilter) : 'All Rooms'}`,
    `Status: ${filters?.statusFilter && filters.statusFilter !== 'ALL' ? filters.statusFilter : 'All Statuses'}`,
    `Date (${tzLabel}): ${filters?.dateFilter ? formatDisplayDate(`${filters.dateFilter}T00:00:00${offset}`, tz) : 'All Dates'}`,
    `Total: ${meetings.length}`,
    `Timezone: ${tz} (${offset})`,
  ].join(' | ');

  rowsXml.push(
    `<row r="1">${buildInlineCell('A1', `Conference Room Schedule Export (${filterSummary})`, 2)}</row>`
  );

  // Row 2: Column Headers
  const headerCells = headers
    .map((header, idx) => buildInlineCell(`${colLetter(idx)}2`, header, 1))
    .join('');
  rowsXml.push(`<row r="2">${headerCells}</row>`);

  // Rows 3+: Data rows
  meetings.forEach((meeting, rowIdx) => {
    const excelRow = rowIdx + 3;
    const roomName =
      rooms.find((r) => r.id === meeting.roomId)?.name ?? meeting.roomId;

    const values = [
      roomName,
      meeting.projectName,
      formatDisplayDate(meeting.fromTime, tz),
      formatIstTime12(meeting.fromTime, tz),
      formatIstTime12(meeting.toTime, tz),
      meeting.leadName,
      meeting.requesterName || meeting.leadName,
      meeting.status,
      meeting.rejectionReason ?? '',
      meeting.description,
    ];

    const cells = values
      .map((val, colIdx) =>
        buildInlineCell(`${colLetter(colIdx)}${excelRow}`, val, 0)
      )
      .join('');
    rowsXml.push(`<row r="${excelRow}">${cells}</row>`);
  });

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml.join('')}</sheetData>
</worksheet>`;
}

function createZipArchive(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression: STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, data);

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralChunks.reduce((acc, c) => acc + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let pos = 0;

  for (const chunk of localChunks) {
    output.set(chunk, pos);
    pos += chunk.length;
  }
  for (const chunk of centralChunks) {
    output.set(chunk, pos);
    pos += chunk.length;
  }
  output.set(eocd, pos);

  return output;
}

/**
 * Builds a valid OOXML (.xlsx) workbook binary containing the filtered meetings in IST.
 */
export function buildMeetingsXlsxBytes(
  meetings: readonly Meeting[],
  rooms: readonly ConferenceRoom[],
  filters?: MeetingExportFilters
): Uint8Array {
  const encoder = new TextEncoder();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Meetings Schedule" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E40AF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E40AF"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
</styleSheet>`;

  const sheetXml = buildWorksheetXml(meetings, rooms, filters);

  return createZipArchive([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml) },
    { name: 'xl/worksheets/sheet1.xml', data: encoder.encode(sheetXml) },
  ]);
}

export function buildMeetingsExportFilename(
  filters: MeetingExportFilters
): string {
  const prefix = (filters.filePrefix || 'conference-meetings').trim();
  const parts: string[] = [prefix];
  if (filters.roomFilter && filters.roomFilter !== 'ALL') {
    parts.push(filters.roomFilter.toLowerCase());
  }
  if (filters.statusFilter && filters.statusFilter !== 'ALL') {
    parts.push(filters.statusFilter.toLowerCase());
  }
  if (filters.dateFilter) {
    parts.push(filters.dateFilter);
  }
  if (parts.length === 1) {
    parts.push('all');
  }
  return `${parts.join('-')}.xlsx`;
}

export function downloadMeetingsExcel(
  meetings: readonly Meeting[],
  rooms: readonly ConferenceRoom[],
  filters: MeetingExportFilters
): string {
  const bytes = buildMeetingsXlsxBytes(meetings, rooms, filters);
  const filename = buildMeetingsExportFilename(filters);

  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return filename;
}
