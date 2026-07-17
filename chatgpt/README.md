# Blend Blitz

An original mini browser arena game: use a colour sprayer to camouflage yourself in **Blend Run**, or find disguised bots in **Spotter Sprint**.

## Play it

Open `index.html` in a modern browser. No install, account, artwork download, or game server is needed for solo play.

## Controls

- **WASD / arrow keys** — move
- **Mouse (hold)** — sample the aimed surface colour and spray it onto your character
- **Space** — pose; it makes you less noticeable while still
- **Q** — place a temporary decoy in Blend Run

## Party Lab

Party Lab uses the browser's `BroadcastChannel` to run a co-op Blend Run across tabs opened in the **same browser profile and device**. Player movement, paint, decoys, the seeker, timer, and result are synchronised within that local browser party. It is deliberately labelled as local: a true friends-over-the-internet room code needs a hosted real-time backend (for example, a WebSocket server plus authentication and room state).

All UI, names, visual design, mechanics, and sound effects in this mini game are original and do not use the referenced game's assets or branding.
