# FFmpeg audio compatibility

OpenStreamPlayer runs FFmpeg as a separate process to convert unsupported VOD
audio to AAC. Video is copied without re-encoding.

The executable is supplied by ffmpeg-static 5.3.0, binary release b6.1.1:
https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1

FFmpeg and this binary distribution are licensed under GPL v3. The executable's
LICENSE and README (including its source revision and build configuration) ship
alongside it in resources/app.asar.unpacked/node_modules/ffmpeg-static.

FFmpeg source: https://github.com/FFmpeg/FFmpeg
Binary build scripts: https://github.com/eugeneware/ffmpeg-static
Windows binary source revision: https://github.com/FFmpeg/FFmpeg/commit/e38092ef93
