# 1.4.1 — Adjusted video black screen: issue

## Expected vs actual

Expected: opening a video with a colour adjustment/preset displays decoded frames through the native adjustment renderer and plays normally.

Actual on the OnePlus Nord AC2001 (Android 12), running 1.4.0 versionCode 29: opening `1000506541.mp4` shows a black player. Logcat reports `call to OpenGL ES API with no current context` followed by `ExpoModulesCore: Couldn't create view of type class expo.modules.adjustedvideo.AdjustedVideoView` with `InvocationTargetException`.

## Reproduction

1. Open the Videos tab and select the 8-second colour-bar clip.
2. The selected item has a persisted non-identity adjustment, so `VideoPlayer` mounts `AdjustedVideoView`.
3. Native view construction fails; the player area remains black.

## Root causes

- `AdjustedVideoView` initializes `program = AdjustmentProgram()` as a property. The program compiles and links GLES shaders on the UI thread during view construction, before an EGL context exists, so construction throws.
- The initial GL setup also created the decoder's OES texture before `eglMakeCurrent`; the in-progress corrective change moves texture creation after the context is current and dispatches frame callbacks on the GL handler.
- The fragment shader declares the external decoder texture as `sampler2D`; Android external image textures require `samplerExternalOES` with `GL_OES_EGL_image_external`.
- After the EGL fixes, device QA reached playback preparation but ExoPlayer rejected the custom `DefaultLoadControl`: its playback-start and rebuffer thresholds were mistakenly set to `DEFAULT_MIN_BUFFER_MS` / `DEFAULT_MAX_BUFFER_MS`. With a 20-second minimum buffer, the 50-second playback-start threshold is invalid (`minBufferMs cannot be less than bufferForPlaybackMs`). These thresholds must use the dedicated playback/rebuffer constants.
- Once playback succeeded, exercising **Adjust** exposed a gesture conflict: the viewer-wide tap gesture also owns taps on the bottom controls and adjustment panel, toggling chrome instead of reliably activating the pressed control. The gesture detector must cover the video surface only, not the interactive overlays.

## Acceptance

- The adjusted view constructs without ExpoModulesCore/libEGL errors.
- The colour-bar clip renders visibly with an adjustment active and playback position advances.
- Resetting adjustments returns to the expo-video path without errors.
- Static checks and native compilation stay green within the configured Gradle memory cap.
