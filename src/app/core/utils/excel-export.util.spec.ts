import { ConferenceRoom, Meeting } from '../models/meeting.model';
import {
  buildMeetingsExportFilename,
  buildMeetingsXlsxBytes,
} from './excel-export.util';

describe('excel-export.util', () => {
  const rooms: ConferenceRoom[] = [
    { id: 'room-a', name: 'Conference Room' },
    { id: 'room-b', name: 'Board Room' },
  ];

  const sampleMeetings: Meeting[] = [
    {
      id: 'm-1',
      roomId: 'room-a',
      userId: 'u-1',
      requesterName: 'Sakshi',
      projectName: '=SUM(A1:A2)',
      fromTime: '2026-12-06T09:30:00+05:30',
      toTime: '2026-12-06T11:00:00+05:30',
      description: 'Review & planning <urgent>',
      leadName: 'Sakshi',
      status: 'CONFIRMED',
      rejectionReason: null,
      createdAt: '2026-12-05T08:00:00Z',
      updatedAt: '2026-12-05T08:00:00Z',
    },
  ];

  it('should build descriptive filter-based .xlsx filenames', () => {
    expect(
      buildMeetingsExportFilename({
        roomFilter: 'ALL',
        statusFilter: 'ALL',
        dateFilter: '',
      })
    ).toBe('conference-meetings-all.xlsx');

    expect(
      buildMeetingsExportFilename({
        roomFilter: 'room-a',
        statusFilter: 'CONFIRMED',
        dateFilter: '2026-12-06',
      })
    ).toBe('conference-meetings-room-a-confirmed-2026-12-06.xlsx');
  });

  it('should generate valid ZIP/XLSX container bytes with sanitized cells and IST times', () => {
    const bytes = buildMeetingsXlsxBytes(sampleMeetings, rooms, {
      roomFilter: 'room-a',
      statusFilter: 'CONFIRMED',
      dateFilter: '2026-12-06',
    });

    // ZIP Local File Header signature 'PK\x03\x04'
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const decoded = new TextDecoder().decode(bytes);
    expect(decoded).toContain('xl/worksheets/sheet1.xml');
    expect(decoded).toContain('Conference Room');
    expect(decoded).toContain('06-12-2026');
    // Formula prefix escaped with leading apostrophe and XML characters escaped
    expect(decoded).toContain('&apos;=SUM(A1:A2)');
    expect(decoded).toContain('Review &amp; planning &lt;urgent&gt;');
  });
});
