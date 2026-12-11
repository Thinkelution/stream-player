import { parseGuideDate, validProgram } from './epgTime';
test('provider epoch overrides ambiguous server wall time', () => {
  expect(parseGuideDate('2026-12-11 06:30:00', '1796968800').toISOString()).toBe(new Date(1796968800000).toISOString());
});
test('XMLTV offsets and provider zones resolve to the same instant', () => {
  expect(parseGuideDate('20261211063000 +0530').toISOString()).toBe('2026-12-11T01:00:00.000Z');
  expect(parseGuideDate('2026-12-11 06:30:00', undefined, 'Asia/Kolkata').toISOString()).toBe('2026-12-11T01:00:00.000Z');
  expect(parseGuideDate('2026-07-11 06:30:00', undefined, 'America/New_York').toISOString()).toBe('2026-07-11T10:30:00.000Z');
});
test('invalid, expired, reversed and untitled schedules are rejected', () => {
  const now = new Date('2026-12-11T01:00:00Z');
  const good = {title:'News',startDate:new Date('2026-12-11T00:30:00Z'),stopDate:new Date('2026-12-11T01:30:00Z')};
  expect(validProgram(good,now)).toBeTruthy();
  for (const patch of [{title:''},{startDate:new Date(NaN)},{stopDate:good.startDate},{stopDate:now}]) expect(validProgram({...good,...patch},now)).toBeFalsy();
});
