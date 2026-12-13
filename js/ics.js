const CRLF = '\r\n';
const MAX_LINE_OCTETS = 75;
const DEFAULT_DURATION_MS = 30 * 60 * 1000;

function utf8ByteLength(ch) {
  const cp = ch.codePointAt(0);
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

function isValidDate(d) {
  return d instanceof Date && !Number.isNaN(d.getTime());
}

function formatUTC(d) {
  return (
    pad4(d.getUTCFullYear()) +
    pad2(d.getUTCMonth() + 1) +
    pad2(d.getUTCDate()) +
    'T' +
    pad2(d.getUTCHours()) +
    pad2(d.getUTCMinutes()) +
    pad2(d.getUTCSeconds()) +
    'Z'
  );
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y, m) {
  const days = [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[m - 1];
}

function parseAllDayRange(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12) return null;
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;

  let nextYear = year;
  let nextMonth = month;
  let nextDay = day + 1;
  if (nextDay > maxDay) {
    nextDay = 1;
    nextMonth += 1;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
  }

  return {
    start: pad4(year) + pad2(month) + pad2(day),
    end: pad4(nextYear) + pad2(nextMonth) + pad2(nextDay),
  };
}

function validHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeSingleLine(value) {
  if (value == null) return '';
  return String(value).replace(/[\r\n]+/g, '');
}

export function escapeText(s) {
  if (s == null) return '';
  return String(s)
    .replace(/\r/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

export function foldLine(line) {
  const str = String(line ?? '');
  if (str.length === 0) return '';

  const chunks = [];
  let current = '';
  let bytes = 0;

  for (const ch of str) {
    const chBytes = utf8ByteLength(ch);
    if (bytes + chBytes > MAX_LINE_OCTETS && current.length > 0) {
      chunks.push(current);
      current = ' ' + ch;
      bytes = 1 + chBytes;
    } else {
      current += ch;
      bytes += chBytes;
    }
  }

  chunks.push(current);
  return chunks.join(CRLF);
}

export function buildICS({ calName = 'ThisFreakingList', events = [], now = new Date() } = {}) {
  const stampDate = isValidDate(now) ? now : new Date();
  const dtstamp = formatUTC(stampDate);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ThisFreakingList//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  if (calName != null && String(calName).length > 0) {
    lines.push(`X-WR-CALNAME:${escapeText(calName)}`);
  }

  lines.push(
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  );

  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev !== 'object') continue;

    let dtstartLine;
    let dtendLine;

    if (ev.allDay) {
      const range = parseAllDayRange(ev.date);
      if (!range) continue;
      dtstartLine = `DTSTART;VALUE=DATE:${range.start}`;
      dtendLine = `DTEND;VALUE=DATE:${range.end}`;
    } else {
      if (!isValidDate(ev.start)) continue;
      let endDate;
      if (ev.end !== undefined && ev.end !== null) {
        if (!isValidDate(ev.end)) continue;
        // DTEND must be after DTSTART (RFC 5545); fall back to the default length
        endDate = ev.end > ev.start ? ev.end : new Date(ev.start.getTime() + DEFAULT_DURATION_MS);
      } else {
        endDate = new Date(ev.start.getTime() + DEFAULT_DURATION_MS);
      }
      dtstartLine = `DTSTART:${formatUTC(ev.start)}`;
      dtendLine = `DTEND:${formatUTC(endDate)}`;
    }

    const uid = sanitizeSingleLine(ev.uid);
    const title = ev.title == null ? '' : String(ev.title);

    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${dtstamp}`,
      dtstartLine,
      dtendLine,
      `SUMMARY:${escapeText(title)}`,
    );

    if (ev.location != null && String(ev.location).length > 0) {
      lines.push(`LOCATION:${escapeText(ev.location)}`);
    }

    if (ev.description != null && String(ev.description).length > 0) {
      lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
    }

    const url = validHttpUrl(ev.url);
    if (url) {
      lines.push(`URL:${url}`);
    }

    if (Array.isArray(ev.alarms) && ev.alarms.length > 0) {
      const seen = new Set();
      const alarmDesc = escapeText(title || 'Reminder');

      for (const rawMinutes of ev.alarms) {
        if (typeof rawMinutes !== 'number' || !Number.isFinite(rawMinutes)) continue;
        const minutes = Math.round(rawMinutes) || 0;
        if (seen.has(minutes)) continue;
        seen.add(minutes);

        let trigger;
        if (minutes > 0) {
          trigger = `-PT${minutes}M`;
        } else if (minutes === 0) {
          trigger = 'PT0M';
        } else {
          trigger = `PT${Math.abs(minutes)}M`;
        }

        lines.push(
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          `TRIGGER:${trigger}`,
          `DESCRIPTION:${alarmDesc}`,
          'END:VALARM',
        );
      }
    }

    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return lines.map(foldLine).join(CRLF) + CRLF;
}
