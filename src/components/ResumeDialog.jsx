import React, { useEffect, useRef } from 'react';
export default function ResumeDialog({ request, onChoose, onCancel }) {
  const ref = useRef(null);
  useEffect(() => {
    if (request) ref.current?.showModal?.();
    else ref.current?.close?.();
  }, [request]);
  return <dialog ref={ref} className="resume-dialog" aria-labelledby="resume-title" onCancel={onCancel}>
    {request && <><span className="eyebrow">Continue your story</span><h2 id="resume-title">{request.channel.episodeTitle || request.channel.name}</h2><p>You stopped at {Math.floor(request.position / 60)}:{String(Math.floor(request.position % 60)).padStart(2, '0')}. Where would you like to start?</p><div className="resume-actions"><button className="btn btn-primary" onClick={() => onChoose(true)}>Resume</button><button className="btn btn-secondary" onClick={() => onChoose(false)}>Start from beginning</button><button className="text-action" onClick={onCancel}>Cancel</button></div></>}
  </dialog>;
}
