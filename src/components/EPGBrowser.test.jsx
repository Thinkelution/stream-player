import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EPGBrowser from './EPGBrowser';
import { getChannelKey } from '../channelHistory';
global.IS_REACT_ACT_ENVIRONMENT = true;
test('EPG filters favorites and categories and starts the chosen channel', async () => {
  const node = document.createElement('div'); document.body.appendChild(node); const root = createRoot(node);
  const channels = [{name:'News',group:'News',url:'news'}, {name:'Sport',group:'Sports',url:'sports'}]; const onSelect = jest.fn();
  await act(async () => root.render(<EPGBrowser channels={channels} favorites={[getChannelKey(channels[1])]} getPrograms={() => [{title:'Current show', start:'now', label:'Now', timeRange:'12-13', progress:10}]} onSelect={onSelect} />));
  act(() => [...node.querySelectorAll('button')].find(b=>b.textContent==='Favorites').click());
  expect(node.querySelectorAll('.epg-channel-row')).toHaveLength(1); expect(node.querySelector('.epg-channel-row').textContent).toContain('Sport');
  act(() => node.querySelector('.epg-channel-button').click()); expect(onSelect).toHaveBeenCalledWith(channels[1]);
  act(() => node.querySelector('[aria-label="Category"]').click());
  expect(node.querySelector('.category-options').textContent).toContain('Sports');
  expect(node.querySelector('.category-options').textContent).not.toContain('News');
  act(() => root.unmount()); node.remove();
});


test('only scheduled channels are displayed while background discovery is loading', async () => {
  const node = document.createElement('div'); const root = createRoot(node);
  const channels = [{name:'Empty',url:'empty',streamId:1}, {name:'News',url:'news',streamId:2}];
  const schedules = {news:[{title:'Bulletin',start:'now',label:'Now',timeRange:'12-13'}]};
  await act(async () => root.render(<EPGBrowser channels={channels} favorites={[]} getPrograms={channel => schedules[channel.url] || []} loading />));
  expect(node.querySelectorAll('.epg-channel-row')).toHaveLength(1);
  expect(node.querySelector('.epg-channel-row').textContent).toContain('Bulletin');
  expect(node.textContent).not.toContain('Check more');
  expect(node.textContent).toContain('Loading schedules');
  act(() => root.unmount());
});
