import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useCachedEpg, { pruneEpg } from './useCachedEpg';
global.IS_REACT_ACT_ENVIRONMENT = true;
let setData;
function Harness({source}) { const [data,update,ready]=useCachedEpg(source); setData=update; return <span>{ready ? JSON.stringify(data) : 'loading'}</span>; }
const program=()=>({title:'Cached news',start:new Date(Date.now()-60000).toISOString(),stop:new Date(Date.now()+60000).toISOString()});
afterEach(()=>{delete window.electronAPI; jest.useRealTimers();});
test('restores schedules before network refresh and saves updated schedules for reopening', async()=>{
  jest.useFakeTimers();
  let disk={version:1,data:{news:[program()]}};
  window.electronAPI={getEpgCache:jest.fn(async()=>disk),setEpgCache:jest.fn(async(source,cache)=>{disk=cache;})};
  const node=document.createElement('div'); let root=createRoot(node);
  await act(async()=>root.render(<Harness source="provider-one"/>));
  expect(node.textContent).toContain('Cached news');
  act(()=>setData({news:[{...program(),title:'Updated news'}]}));
  await act(async()=>jest.advanceTimersByTime(2000));
  expect(window.electronAPI.setEpgCache).toHaveBeenCalledTimes(1);
  act(()=>root.unmount()); root=createRoot(node);
  await act(async()=>root.render(<Harness source="provider-one"/>));
  expect(node.textContent).toContain('Updated news');
  act(()=>root.unmount());
});
test('ignores late cache reads from a previous source and handles corrupt cache', async()=>{
  let resolveFirst;
  window.electronAPI={getEpgCache:jest.fn(source=>source==='one' ? new Promise(resolve=>{resolveFirst=resolve;}) : Promise.resolve({version:1,data:null}))};
  const node=document.createElement('div'); const root=createRoot(node);
  await act(async()=>root.render(<Harness source="one"/>));
  await act(async()=>root.render(<Harness source="two"/>));
  await act(async()=>resolveFirst({version:1,data:{news:[program()]}}));
  expect(node.textContent).toBe('{}');
  act(()=>root.unmount());
});
test('drops expired and invalid cached schedules',()=>{
  const valid = program();
  expect(pruneEpg({news:[valid],expired:[{...valid,stop:'2000-01-01T00:00:00Z'}],bad:[null,{title:'Broken'}]})).toEqual({news:[valid]});
});
