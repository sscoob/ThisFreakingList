import test from 'node:test';
import assert from 'node:assert/strict';
import { buildICS, escapeText, foldLine } from '../js/ics.js';

function unfold(text) {
  return text.replace(/\r\n /g, '');
}

test('escapeText escapes backslash, semicolon, comma, newline and strips CR', () => {
  const input = 'a\\b;c,d\r\ne\rf\ng';
  const expected = 'a\\\\b\\;c\\,d\\nef\\ng';
  assert.equal(escapeText(input), expected);
});

test('foldLine keeps every physical line <= 75 UTF-8 octets and round-trips multibyte/emoji/Filipino text', () => {
  const samples = [
    'SUMMARY:' + 'A'.repeat(200),
    'DESCRIPTION:Magbayad ng kuryente — ₱2,500 sa Meralco; mañana ñ Ñ café résumé ' + '₱'.repeat(40),
    'SUMMARY:' + '🎉🔥🚀🇵🇭'.repeat(25),
    'SUMMARY:' + 'x'.repeat(72) + '🔥' + 'y'.repeat(72) + 'ñ' + 'z'.repeat(73) + '₱',
  ];

  for (const line of samples) {
    const folded = foldLine(line);
    const physicalLines = folded.split('\r\n');

    for (let i = 0; i < physicalLines.length; i += 1) {
      const phys = physicalLines[i];
      const octets = Buffer.byteLength(phys, 'utf8');
      assert.ok(octets <= 75, `Line ${i} exceeded 75 octets: ${octets}`);
      if (i > 0) {
        assert.ok(phys.startsWith(' '), `Continuation line ${i} must start with space`);
      }
      // Verify no broken UTF-16 surrogate halves
      assert.equal(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(phys),
        false,
        `Line ${i} contains a split surrogate pair`,
      );
    }

    assert.equal(unfold(folded), line);
  }
});

test('buildICS enforces CRLF everywhere, final CRLF, headers, and <=75 octets per line', () => {
  const now = new Date('2026-12-13T14:30:00Z');
  const ics = buildICS({
    calName: 'ThisFreakingList, Main; Tasks',
    now,
    events: [
      {
        uid: 'evt-1@tfl',
        title: 'Finish pitch deck 🚀 with ₱10,000 budget; check C:\\docs\\final',
        start: new Date('2026-12-19T10:00:00+08:00'),
        location: 'Quezon City, PH',
        description: 'Line 1\r\nLine 2; comma, slash\\end',
        url: 'https://example.com/tasks/evt-1',
      },
    ],
  });

  assert.ok(ics.endsWith('\r\n'), 'Must end with CRLF');
  // No bare LF and no bare CR
  assert.equal(/(?<!\r)\n/.test(ics), false, 'Found bare LF');
  assert.equal(/\r(?!\n)/.test(ics), false, 'Found bare CR');

  const physicalLines = ics.slice(0, -2).split('\r\n');
  for (const line of physicalLines) {
    assert.ok(
      Buffer.byteLength(line, 'utf8') <= 75,
      `Physical line exceeds 75 octets: ${Buffer.byteLength(line, 'utf8')} -> ${line}`,
    );
  }

  const unfoldedLines = unfold(ics).slice(0, -2).split('\r\n');
  assert.equal(unfoldedLines[0], 'BEGIN:VCALENDAR');
  assert.ok(unfoldedLines.includes('VERSION:2.0'));
  assert.ok(unfoldedLines.includes('PRODID:-//ThisFreakingList//EN'));
  assert.ok(unfoldedLines.includes('CALSCALE:GREGORIAN'));
  assert.ok(unfoldedLines.includes('METHOD:PUBLISH'));
  assert.ok(unfoldedLines.includes('X-WR-CALNAME:ThisFreakingList\\, Main\\; Tasks'));
  assert.ok(unfoldedLines.includes('REFRESH-INTERVAL;VALUE=DURATION:PT1H'));
  assert.ok(unfoldedLines.includes('X-PUBLISHED-TTL:PT1H'));
  assert.ok(unfoldedLines.includes('DTSTAMP:20261213T143000Z'));
  assert.ok(unfoldedLines.includes('DTSTART:20261219T020000Z'));
  assert.ok(unfoldedLines.includes('DTEND:20261219T023000Z'));
  assert.ok(unfoldedLines.includes('LOCATION:Quezon City\\, PH'));
  assert.ok(unfoldedLines.includes('DESCRIPTION:Line 1\\nLine 2\\; comma\\, slash\\\\end'));
  assert.ok(unfoldedLines.includes('URL:https://example.com/tasks/evt-1'));
  assert.equal(unfoldedLines.at(-1), 'END:VCALENDAR');
});

test('buildICS handles all-day DTEND rollovers cleanly with pure date math', () => {
  const ics = buildICS({
    calName: 'Dates',
    now: new Date('2026-12-13T00:00:00Z'),
    events: [
      { uid: 'ny', title: 'New Year Eve', allDay: true, date: '2026-12-31' },
      { uid: 'leap1', title: 'Leap Eve', allDay: true, date: '2028-02-28' },
      { uid: 'leap2', title: 'Leap Day', allDay: true, date: '2028-02-29' },
      { uid: 'nonleap', title: 'Non-leap Feb End', allDay: true, date: '2026-02-28' },
      { uid: 'bad-day', title: 'Invalid', allDay: true, date: '2026-02-30' },
    ],
  });

  const unfolded = unfold(ics);
  assert.ok(unfolded.includes('UID:ny\r\nDTSTAMP:20261213T000000Z\r\nDTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101'));
  assert.ok(unfolded.includes('UID:leap1\r\nDTSTAMP:20261213T000000Z\r\nDTSTART;VALUE=DATE:20280228\r\nDTEND;VALUE=DATE:20280229'));
  assert.ok(unfolded.includes('UID:leap2\r\nDTSTAMP:20261213T000000Z\r\nDTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301'));
  assert.ok(unfolded.includes('UID:nonleap\r\nDTSTAMP:20261213T000000Z\r\nDTSTART;VALUE=DATE:20260228\r\nDTEND;VALUE=DATE:20260301'));
  assert.equal(unfolded.includes('UID:bad-day'), false);
});

test('buildICS formats and deduplicates VALARM triggers (15, 0, -480)', () => {
  const ics = buildICS({
    calName: 'Alarms',
    now: new Date('2026-12-13T00:00:00Z'),
    events: [
      {
        uid: 'alarm-1',
        title: 'Standup, Team; A',
        start: new Date('2026-12-19T10:00:00+08:00'),
        end: new Date('2026-12-19T11:00:00+08:00'),
        alarms: [15, 0, 15, -480, -0, -480],
      },
    ],
  });

  const unfolded = unfold(ics);
  const triggers = [...unfolded.matchAll(/^TRIGGER:(.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(triggers, ['-PT15M', 'PT0M', 'PT480M']);

  const alarmBlocks = unfolded.match(/BEGIN:VALARM[\s\S]*?END:VALARM/g) || [];
  assert.equal(alarmBlocks.length, 3);
  for (const block of alarmBlocks) {
    assert.ok(block.includes('ACTION:DISPLAY\r\n'));
    assert.ok(block.includes('DESCRIPTION:Standup\\, Team\\; A\r\n'));
  }
  assert.ok(unfolded.includes('DTEND:20261219T030000Z'));
});

test('buildICS skips invalid Date events and omits invalid URLs and empty optionals', () => {
  const ics = buildICS({
    calName: 'Edge',
    now: new Date('2026-12-13T00:00:00Z'),
    events: [
      { uid: 'bad-start', title: 'Bad Start', start: new Date('not-a-date') },
      { uid: 'bad-end', title: 'Bad End', start: new Date('2026-12-19T10:00:00Z'), end: new Date('nope') },
      { uid: 'missing-start', title: 'Missing Start' },
      {
        uid: 'good-1',
        title: 'Clean Event',
        start: new Date('2026-12-19T10:00:00+08:00'),
        location: '',
        description: '',
        url: 'javascript:alert(1)',
      },
    ],
  });

  const unfolded = unfold(ics);
  assert.equal(unfolded.includes('UID:bad-start'), false);
  assert.equal(unfolded.includes('UID:bad-end'), false);
  assert.equal(unfolded.includes('UID:missing-start'), false);
  assert.ok(unfolded.includes('UID:good-1'));
  assert.equal(unfolded.includes('LOCATION:'), false);
  assert.equal(unfolded.includes('DESCRIPTION:'), false);
  assert.equal(unfolded.includes('URL:'), false);
});
