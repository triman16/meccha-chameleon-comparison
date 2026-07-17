# 🦎 CAMO CHAMELEON — fan tribute

An original, fan-made mini game inspired by paint-camouflage hide & seek games
(à la MECCHA CHAMELEON). Not affiliated with the original developers — all code
and art here are procedurally generated and written from scratch.

## How to start

**Easiest:** double-click `index.html` (needs an internet connection the first
time, to fetch the 3D engine from a CDN).

**Better (always loads the latest version):** if you have Node.js installed,
open a terminal in this folder and run:

```
node serve.js
```

then open http://localhost:8371 in your browser.

## How to play

You are a white mannequin. **Paint yourself to melt into the room.**
Your hiding spot, your pose, and above all your art skills decide if you survive!

| Key | Action |
|-----|--------|
| W A S D | move (Shift = run, Space = jump, C = crouch) |
| Mouse | look around; hold left button to spray / shoot |
| **F** | Paint Mode — orbit your own body and spray it (color wheel, brightness bar, swatch palette, hex input, metallic/roughness) |
| Right-click / Alt | **3D eyedropper** — steal the exact color of whatever you're aiming at |
| R | change pose: stand → crouch → lie down |
| 1–8 | quick palette colors |
| Tab | player list |
| Esc, then Q | quit to menu |

### Round flow
1. **Paint & hide** — hiders paint themselves and find a spot; seekers are blindfolded.
2. **Keep hiding!** — seekers hunt with paint rifles. Get splatted = found.
3. **Answer check** — survivors are revealed. Results & scores.

### Game modes
- **Classic Hide & Seek** — survive until the timer runs out.
- **Multiplying Oni (infection)** — everyone found joins the seeker team. Last chameleon wins.
- **Paint Studio** — no seekers, just you and the color wheel.

### Maps
- **Party Mansion** — green damask wallpaper, checkered floor, chandeliers, balloons.
- **Funny Farm Room** — a giant playroom with prop cows, hay bales and white fences.

## Playing with friends

1. One player picks **Create Party** → gets a 5-letter code.
2. Friends pick **Join Party** and type the code. That's it — no accounts, no setup.
3. The host starts the match; empty slots are filled with bots.

Friends need this same game folder (send it to them zipped) or can open the
game from the same URL if you host it somewhere. An internet connection is
required for party play (peer-to-peer via WebRTC).

## Tips
- The **eyedropper is your best friend**: aim at the wall behind your hiding
  spot, right-click, then spray yourself in that exact color.
- Lying down (**R**) next to matching colors makes you very hard to spot.
- Standing in the open is conspicuous even with perfect paint.
- Hiders can also spray small paint blobs on the world to blend their outline.
