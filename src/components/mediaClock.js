export const mediaPosition = (video, clock) => (Number.isFinite(video?.currentTime) ? video.currentTime : 0) + (clock?.offset || 0);
export const mediaDuration = (video, clock) => clock?.duration || (Number.isFinite(video?.duration) ? video.duration : 0);
export const seekMedia = (video, clock, position) => {
  if (clock) clock.seek(position);
  else video.currentTime = position;
};
