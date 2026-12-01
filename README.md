# AFA HUB OS

A lightweight, adaptive browser desktop shell for phones and low-memory laptops/Chromebooks.

## Included in this first release
- Responsive phone and desktop layouts.
- Start menu, taskbar, desktop app launcher, draggable desktop windows, maximize and split snapping.
- Local file selection and optional folder selection, with on-demand image/audio/video previews and object-URL cleanup.
- Device-local notes, clipboard snippets, research notes, and an HTML scratchpad.
- Shortcuts to GitHub, Vercel, Google Drive, Colab, Gmail, Maps, and Onshape.
- Small offline shell cache through a service worker.

## Important boundaries
- This is a web desktop shell, not a replacement operating system or a native filesystem mount. Browsers can only read files the user explicitly selects.
- Browser-local notes are not a Google-account cloud vault and are not synced between devices.
- External services open in a new tab; this static app does not authenticate users to those services.
- Cloud compute is not provisioned here. No paid GPU, VM, API credit, or subscription is started.
- Google sign-in, multi-user account isolation, GitHub write access, and Vercel deployment automation are not claimed or implemented. Do not paste access tokens into this client.

## Run locally
Serve this directory over HTTP (service workers require HTTPS or localhost). Example: `python3 -m http.server 8000`.

## Verify
Run `node tests/smoke.mjs`. The app has no build step or framework dependency.