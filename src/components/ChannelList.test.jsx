import React, { act, useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ChannelList from './ChannelList';
import { getFavoriteKeys } from '../channelHistory';
global.IS_REACT_ACT_ENVIRONMENT = true;
let container, root;
const channels = [
  { name: 'News One', group: 'Favorites', url: 'one.m3u8' },
  { name: 'Sports Two', group: 'Sports', url: 'two.m3u8' },
];
const favorites = [];
const recentChannels = [channels[1], channels[0]];
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const render = props => act(() => root.render(<ChannelList channels={channels} favorites={favorites} getFavoriteKeys={getFavoriteKeys} {...props} />));
test('provider categories cannot collide with Favorites and display their counts', () => {
  render();
  act(() => container.querySelector('[aria-label="Category"]').click());
  const option = [...container.querySelectorAll('.category-options button')].find(button => button.textContent === 'Favorites1');
  expect(option).toBeDefined();
  act(() => option.click());
  expect([...container.querySelectorAll('.channel-name')].map(node => node.textContent)).toEqual(['News One']);
});
test('recent channels retain newest-first order and selection behavior', () => {
  const onSelect = jest.fn(); render({ recentChannels, onSelect });
  act(() => [...container.querySelectorAll('button')].find(button => button.textContent === 'Recently viewed').click());
  expect([...container.querySelectorAll('.channel-name')].map(node => node.textContent)).toEqual(['Sports Two', 'News One']);
  act(() => container.querySelector('.channel-item').click()); expect(onSelect).toHaveBeenCalledWith(channels[1]);
});
test('visible-channel notification settles after parent updates', () => {
  const notified = jest.fn();
  function Parent() {
    const [count, setCount] = useState(0);
    const onVisibleChannelsChange = useCallback(items => { notified(); setCount(items.length); }, []);
    return <><span>{count}</span><ChannelList channels={channels} favorites={favorites} getFavoriteKeys={getFavoriteKeys} onVisibleChannelsChange={onVisibleChannelsChange} /></>;
  }
  act(() => root.render(<Parent />)); expect(notified).toHaveBeenCalledTimes(1);
});
