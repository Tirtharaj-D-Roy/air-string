# Air String

A musical instrument you play in the air. Pinch to draw a string of light on your webcam picture, then pluck it with a fingertip to hear a real piano note. Longer strings sound lower.

**Play it:** https://tirtharaj-d-roy.github.io/air-string/

## How to play

| Action | With your hands | With a mouse |
| --- | --- | --- |
| Draw a string | Pinch thumb, index and middle finger, pull, let go | Drag |
| Play a note | Open your hand and sweep across a string | Sweep across it |
| Retune | Pinch one end and stretch it | Drag one end |
| Delete | Shrink it to almost nothing, or press Undo | Same |

A faster sweep is louder. Choose a key and scale to make every string land on a note that fits.

## How it works

- `tracker.js` runs MediaPipe hand tracking in a Web Worker, so drawing stays smooth.
- `app.js` turns the 21 points on each hand into pinches and plucks, draws the strings on a canvas, and plays piano recordings with the Web Audio API.
- Everything runs in the browser. The camera picture is never uploaded.

There is no build step. To run it locally:

```
python -m http.server 8000
```

Then open http://localhost:8000. The camera needs `localhost` or HTTPS, so opening the file directly will not work.

## Credits

- Idea: Air String by @alapanx on Instagram, inspired by @yurii17k
- Hand tracking: [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google, Apache License 2.0 (`lib/LICENSE-mediapipe.txt`)
- Piano: Salamander Grand Piano V3 by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)
