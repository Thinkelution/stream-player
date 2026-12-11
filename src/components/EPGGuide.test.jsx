import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EPGGuide from './EPGGuide';
global.IS_REACT_ACT_ENVIRONMENT = true;
test('guide stays hidden without current/upcoming programs, including while loading', () => {
  const rootNode = document.createElement('div'); const root = createRoot(rootNode);
  const props = { channel: { name: 'News' }, now: new Date('2026-12-11T12:00:00Z') };
  act(() => root.render(<EPGGuide {...props} epgData={{}} loading />)); expect(rootNode.innerHTML).toBe('');
  act(() => root.render(<EPGGuide {...props} epgData={{ News: [{ title: 'Bulletin', start: '2026-12-11T11:00:00Z', stop: '2026-12-11T13:00:00Z' }] }} />));
  expect(rootNode.textContent).toContain('Bulletin'); act(() => root.unmount());
});
