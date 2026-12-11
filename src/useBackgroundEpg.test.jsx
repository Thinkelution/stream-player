import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useBackgroundEpg from './useBackgroundEpg';
global.IS_REACT_ACT_ENVIRONMENT = true;
function Harness(props) { const loading = useBackgroundEpg(props); return <span>{loading ? 'loading' : 'done'}</span>; }
test('automatically discovers beyond 120 channels with bounded concurrency and no view dependency', async () => {
  jest.useFakeTimers();
  const node = document.createElement('div'); const root = createRoot(node);
  const channels = Array.from({length:125}, (_,i)=>({streamId:i+1,url:String(i)}));
  let active=0, peak=0;
  const loadGuide=jest.fn(async () => { active++; peak=Math.max(peak,active); await Promise.resolve(); active--; });
  await act(async()=>root.render(<Harness channels={channels} enabled sourceKey="one" getPrograms={()=>[]} loadGuide={loadGuide}/>));
  expect(loadGuide).toHaveBeenCalledTimes(3);
  for(let i=0;i<45;i++) await act(async()=>{jest.advanceTimersByTime(150);});
  expect(loadGuide).toHaveBeenCalledTimes(125);
  expect(peak).toBeLessThanOrEqual(3);
  expect(node.textContent).toBe('done');
  act(()=>root.unmount()); jest.useRealTimers();
});
test('stops scheduling and invalidates in-flight results when source changes', async () => {
  const node=document.createElement('div'); const root=createRoot(node);
  const channels=Array.from({length:10},(_,i)=>({streamId:i+1}));
  const pending=[];
  const loadGuide=jest.fn((channel,isCurrent)=>new Promise(resolve=>pending.push({resolve,isCurrent})));
  await act(async()=>root.render(<Harness channels={channels} enabled sourceKey="one" getPrograms={()=>[]} loadGuide={loadGuide}/>));
  expect(loadGuide).toHaveBeenCalledTimes(3);
  act(()=>root.unmount());
  expect(pending.every(item=>!item.isCurrent())).toBe(true);
  await act(async()=>pending.forEach(item=>item.resolve()));
  expect(loadGuide).toHaveBeenCalledTimes(3);
});

test('refreshes cached schedules with favorites and recents ahead of other channels', async () => {
  jest.useFakeTimers();
  const node=document.createElement('div'); const root=createRoot(node);
  const channels=Array.from({length:6},(_,i)=>({streamId:i+1,url:String(i)}));
  const loadGuide=jest.fn(async()=>{});
  await act(async()=>root.render(<Harness channels={channels} enabled sourceKey="one" priorityChannels={[channels[4],channels[2]]} getPrograms={()=>[{title:'Cached'}]} loadGuide={loadGuide}/>));
  expect(loadGuide.mock.calls.map(call=>call[0].streamId)).toEqual([5,3,1]);
  await act(async()=>jest.advanceTimersByTime(150));
  expect(loadGuide).toHaveBeenCalledTimes(6);
  act(()=>root.unmount()); jest.useRealTimers();
});
