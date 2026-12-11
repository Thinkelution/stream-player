# OpenStreamPlayer

OpenStreamPlayer is a native Electron app for streaming M3U8/IPTV content with EPG (Electronic Program Guide), favorites, and responsive channel browsing. Works on macOS (Apple Silicon), Windows, and Linux.

## Features

- Picture-in-Picture button beside fullscreen for a floating video window; Stop or changing streams closes PiP.

- 🎬 Play M3U8 playlists and IPTV streams
- 🎞️ Browse searchable movie and series pages, with Xtream season and episode selection
- 🪟 Fullscreen stays in the main desktop window; repeated launches focus the existing app
- 📺 EPG/Electronic Program Guide integration
- ⚙️ Custom live controls with Stop, quality, CC, mute, volume, and fullscreen
- ⚡ Xtream API loading for providers with slow M3U exports
- 🔍 Search, filter, and favorite channels
- 📱 Responsive modern interface with loading and empty states
- 🔠 Compact text by default with an optional larger font setting
- 🚀 Native desktop app using Electron
- 💻 Cross-platform (macOS, Windows, Linux)

## Home and playback

Configure a source on first launch; later source changes live in the Settings icon.
Home opens first with Continue Watching for movies and individual episodes, recently watched
live channels, and recently finished VOD. Playback positions are saved locally every five
seconds and on pause, seek, stop, and close. Resume entries are separated by source/account;
completed titles restart from the beginning. Saved movies and episodes offer Resume or
Start from beginning; the × on history cards removes an entry. The EPG menu has favorites
and searchable category filters, compact channel rows, and a shared scrolling time ruler.
Channel logos and names stay visible while browsing up to 48 channels per page. Player quality controls appear only for multiple HLS
levels, captions only when tracks exist, and the guide panel only with current/upcoming data. Navigation lives in a compact left menu.
Searchable categories are available in Live TV, Movies, and Series.
Live TV has category counts, search, favorites,
and a recently viewed list (up to 30 successfully played live channels, saved locally).
Selecting a channel opens the dedicated player. **Back to browsing**, Movies, and Series
keep that same stream running in the mini player; expand it to return or close it to stop.
The library virtualizes channel rows for large catalogs and is arranged for 1920×1080 desktops.
Movies and Series use a compact poster dashboard, four category shelves, search, and paginated
category results. VOD playback has a full-width expandable timeline with buffered progress,
elapsed/remaining time, keyboard seeking, and ten-second skip controls.

HLS playlists use hls.js; direct MPEG-TS and FLV use mpegts.js. Extensionless HTTP streams
are detected from their response content type and a bounded prefix probe. Native media files
use the video element, with codec support determined by the runtime. HLS segment formats
are handled by hls.js rather than interpreted as standalone URLs. Xtream **Live stream format**
can be Automatic, HLS, or MPEG-TS; Automatic prefers TS when the provider advertises it.
Live channels appear before the larger VOD catalog finishes loading. Xtream guide data is
cached locally per source and restored on startup. Background refresh checks favorites first,
then recently watched channels, then the rest of the library. Only valid current/upcoming
schedules appear in the guide, with times converted to the computer timezone. Now & Next
is a single horizontally scrolling row. A separate XMLTV URL can also be configured.

The player’s **Open in browser** control opens an available HLS URL in the default browser.
For Xtream live TS streams, it uses the corresponding `.m3u8` URL. In-app playback stops
first to avoid overlapping provider connections. Browser playback depends on HLS support.
The app and installer use a transparent teal play logo, with icons sized for each platform.

Development checks: `npx react-scripts test --watchAll=false --runInBand` and `npm run react-build`.

## Installation

### From Homebrew (macOS)

```bash
brew tap thinkelution/tap
brew install --cask thinkelution/tap/stream-player
```

The current macOS release supports Apple Silicon. OpenStreamPlayer is installed
in `/Applications/OpenStreamPlayer.app` and can be opened from Applications or
with `open -a OpenStreamPlayer`.

### First launch on macOS

This release is ad-hoc signed, so its app bundle has a verifiable signature, but
it is not signed with an Apple Developer ID or notarized by Apple. macOS may block
it as an unidentified developer or display “damaged” even when its ad-hoc signature
is valid. Try **System Settings → Privacy & Security → Open Anyway** if that option
is offered, then confirm **Open**. See
[Apple's instructions](https://support.apple.com/102445).

If no exception is offered, users who trust this release can explicitly approve
only this installed app from Terminal. First verify the bundle; do not continue
if verification fails:

```bash
codesign --verify --deep --strict /Applications/OpenStreamPlayer.app && \
  xattr -dr com.apple.quarantine /Applications/OpenStreamPlayer.app
open -a OpenStreamPlayer
```

Removing quarantine skips Gatekeeper's first-launch check for this copy of the
app. An ad-hoc signature checks bundle integrity, not the publisher's identity or
Apple malware review. The cask does not remove quarantine automatically. An
upgrade may require approval again. Configure your playlist in **Settings**.

The macOS package is a Homebrew **cask**, as it installs a prebuilt `.app` from a
disk image. Maintainers should copy `Casks/stream-player.rb` into the same path in
`Thinkelution/homebrew-tap` and remove the old `Formula/stream-player.rb` there.
For each release, update the version and SHA-256 using the final uploaded DMG.
Do not replace an existing release asset after publishing its checksum; publish
a new version instead.

### Automated desktop builds

GitHub Actions builds desktop installers from `.github/workflows/release-builds.yml`.
Push a version tag such as `v0.1.23` to build macOS, Windows, and Linux artifacts and attach them to the GitHub release. You can also run **Build desktop releases** manually from the Actions tab to produce downloadable test artifacts without creating a release.

The workflow currently produces:

- macOS Apple Silicon DMG/ZIP
- Windows NSIS installer and portable EXE
- Linux AppImage and DEB

Windows and Linux artifacts are unsigned. macOS uses the existing ad-hoc signing flow unless signing credentials are added later.

### Preparing a macOS release

Run `npm run build-mac`. It produces Apple Silicon DMG/ZIP artifacts in `dist/`.
The signing hook seals Electron's nested helpers/frameworks and the outer app,
then requires `codesign --verify --deep --strict` to pass before packaging. It uses
an available Developer ID identity, otherwise an ad-hoc identity. Ad-hoc releases
still need the first-launch approval above. Signing alone does not notarize an app.

Release builds start without a configured playlist and show an add-playlist prompt on first launch. Settings shows the public [iptv-org](https://github.com/iptv-org/iptv) playlist URL only as an M3U placeholder/example. Existing saved playlists and cached channels are kept across reinstall because they live in the user's app data, not inside the app bundle. EPG remains optional because guide URLs vary by source. Configure your own legal playlist, XMLTV guide, or Xtream source in Settings for everyday use.

Before uploading the new version, mount its final DMG and verify the app inside:

```bash
hdiutil attach -nobrowse -readonly dist/OpenStreamPlayer-0.1.20-arm64.dmg
codesign --verify --deep --strict --verbose=2 "/Volumes/OpenStreamPlayer 0.1.20-arm64/OpenStreamPlayer.app"
hdiutil detach "/Volumes/OpenStreamPlayer 0.1.20-arm64"
shasum -a 256 dist/OpenStreamPlayer-0.1.20-arm64.dmg
```

Publish the DMG under the matching GitHub release tag, then update the version and
checksum in the tap's cask. The cask must point to the exact verified artifact.

### From Source

```bash
git clone https://github.com/Thinkelution/stream-player.git
cd stream-player
npm install
npm run dev
```

## Configuration

Create a `.env` file in the project root:

```env
REACT_APP_M3U_URL=http://your-iptv-service.com/get.php?username=YOUR_USERNAME&password=YOUR_PASSWORD&type=m3u_plus&output=mpegts
REACT_APP_EPG_URL=http://your-iptv-service.com/xmltv.php?username=YOUR_USERNAME&password=YOUR_PASSWORD
```

Copy `.env.example` as a template.

## Development

Start the development server:

```bash
npm run dev
```

Build for production:

```bash
# macOS
npm run build-mac

# Windows
npm run build-win

# Both
npm run build
```

## How It Works

1. **M3U Playlist Parsing**: Fetches and parses M3U playlist format with channel metadata
2. **Xtream Catalog Loading**: Fetches live channels, VOD movies, and series metadata through Xtream Codes-compatible APIs
3. **HLS Streaming**: Uses HLS.js for adaptive bitrate streaming, quality selection, and subtitles when available
4. **EPG Integration**: Fetches and displays program guide data in XMLTV format
5. **Channel Management**: Search, filter, favorite, and organize channels by category

## License

MIT

## Privacy

This application connects only to the IPTV provider or playlist URL you configure. Ensure you have the appropriate rights to access streams. Settings includes the public [iptv-org](https://github.com/iptv-org/iptv) playlist URL as an example placeholder; check their repository for their terms, sources, and contribution guidelines before using it. If you use public XMLTV data, review the [iptv-org EPG](https://github.com/iptv-org/epg) project as well.
