# Composed livestream output

These settings apply to the canvas-composed `LobbyMediaPurpose.STREAM` output.
Participant camera and microphone streams retain their existing sender settings,
regardless of their negotiated codec.

| Quality | Actual canvas dimensions | Target frame rate | Video bitrate ceiling |
|---|---|---|---|
| HD (default) | 1280 × 720 | 30 FPS | 2.5 Mbit/s |
| Full HD | 1920 × 1080 | 30 FPS | 4 Mbit/s |

The host selects **Livestream quality** in **Stream Settings → Layout** before
starting the livestream, including while already in the lobby. The choice is
remembered in this browser; existing explicit Full HD selections are retained.
Changing quality updates the stream sender bitrate limit before resizing the
existing canvas. Selection is locked while starting or running the livestream
and unlocked after it stops; camera/microphone tracks are unaffected.

The mixer uses one 30 FPS render timer with `captureStream(0)`, requesting a
frame only after the composed image and overlays are fully drawn. The existing
`contentHint = 'motion'` is retained. Static placeholder artwork is cached at the
selected canvas dimensions. CSS preview sizing does not change output resolution.

The H.264-only livestream transceiver gets `sendEncodings` bitrate and FPS limits
when it is created, before the offer and first encoded picture. `setParameters`
applies the same values with `degradationPreference = 'maintain-framerate'`.
Participant transceivers keep their existing codec negotiation and parameter
settings. Under bandwidth or CPU pressure the browser may reduce resolution or
detail to preserve motion. These are initial tuning values, not a guarantee of
constant perceived quality or a hard limit on each keyframe's size.

The server requests periodic keyframes for the composed stream every four
seconds, using one shared interval across native and compatibility relay paths.
Startup, subscription and loss-recovery requests retain their independent timing
and shared rate limit. Participants get no new periodic request timer.

Live validation should compare actual FPS, encoded bitrate, keyframe size and RTP
bursts, image quality, join/recovery time and HLS segment latency at both presets.
The four-second interval reduces forced refreshes but can lengthen video groups
and HLS segments compared with two seconds.
