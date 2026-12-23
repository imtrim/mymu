# Accessibility

Everyone should be able to listen to their music and manage the server, including people who use a keyboard only, a screen reader, zoom or reduced motion. This page says what works today and what does not.

## What works

- **Keyboard.** Controls are buttons, links and form fields, so Tab reaches them. `Ctrl K` focuses search. With focus outside a control, `Space` plays or pauses and the arrow keys skip tracks; in the full-screen player `F` toggles full screen, `L` the lyrics and `Q` the queue. The queue and playlists can be reordered from the keyboard.
- **Labels.** Icon-only buttons have text labels for screen readers, loading states and notifications are announced as status messages.
- **Reduced motion.** With "reduce motion" set in the system, lyrics jump to the current line instead of scrolling, the full-screen background stops moving and other animations and transitions are cut to an instant.
- **Themes.** Light and dark themes, or the system setting.
- **Small screens.** The layout adapts from phone width up, with a bottom bar on phones.
- **Other apps.** The Subsonic API lets you use any compatible app, including ones built for your platform's accessibility features.

## Known limits

- The web app has not been tested with a screen reader from start to finish, contrast has not been measured against WCAG 2.2 AA, and layouts have not been checked at 200% zoom.
- The full-screen player shows the lyrics over a blurred copy of the cover, which can lower their contrast on bright covers.
- Synced lyrics have no setting for their highlight timing or text size apart from browser zoom.

## Report a barrier

[Open an accessibility report](https://github.com/imtrim/mymu/issues/new?template=accessibility.yml). Tell us what you were trying to do and what got in the way. You do not have to explain why you need it. mymu is maintained by one person in their free time, so there is no promised date for a fix.

## For contributors

- Use real buttons and links, and give icon-only buttons an `aria-label`.
- Every action must work from the keyboard, and focus must stay visible.
- Do not show a state by color alone: add text or an icon.
- Respect `prefers-reduced-motion` for new animations.
