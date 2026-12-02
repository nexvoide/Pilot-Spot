import { describe, expect, it } from 'vitest';
import { parseBlsEvents } from './technical-market.js';
describe('official event calendar', () => {
  it('converts Eastern release times to UTC in winter and discards expired or irrelevant releases', () => {
    const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;TZID=America/New_York:20261204T083000\nSUMMARY:Employment Situation\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART:20261101T133000Z\nSUMMARY:Consumer Price Index\nEND:VEVENT\nBEGIN:VEVENT\nDTSTART:20261203T133000Z\nSUMMARY:Other release\nEND:VEVENT\nEND:VCALENDAR';
    const events = parseBlsEvents(ics, Date.UTC(2026, 11, 2));
    expect(events).toHaveLength(1);
    expect(events[0].time).toBe(Date.UTC(2026, 11, 4, 13, 30));
  });
  it('handles summer daylight saving and folded ICS titles', () => {
    const events = parseBlsEvents('BEGIN:VEVENT\nDTSTART;TZID=America/New_York:20260605T083000\nSUMMARY:Employment \n Situation\nEND:VEVENT', Date.UTC(2026, 5, 1));
    expect(events).toHaveLength(1);
    expect(events[0].time).toBe(Date.UTC(2026, 5, 5, 12, 30));
  });
});
