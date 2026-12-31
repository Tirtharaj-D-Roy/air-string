# Air String

A musical instrument you play in the air. Pinch to draw a string of light on your webcam picture, then pluck it with a fingertip to hear a real piano note. Longer strings sound lower.

**Play it:** https://tirtharaj-d-roy.github.io/air-string/

## How to play

| Action | With your hands | With a mouse |
| --- | --- | --- |
| Draw a string | Pinch thumb and index finger, pull, let go | Drag |
| Play a note | Sweep any open finger across a string | Sweep across it |
| Retune | Pinch one end and stretch it | Drag one end |
| Rest your hand | Make a fist: it won't draw or play | |
| Delete one | Shrink it to almost nothing | Same |
| Undo | Hold a peace sign ✌️ | Undo button or Z |
| Animations | | Effects button |
| Clear the screen | Hold a thumbs down 👎 | Clear button |

Hold a hand sign still until its ring fills. Undo also brings back a cleared screen.

A faster sweep is louder. Choose a key and scale to make every string land on a note that fits.

## How it works

- `tracker.js` cleans up each camera picture and runs MediaPipe hand tracking in a Web Worker, so drawing stays smooth.
- `app.js` reads the 21 points on each hand to tell which fingers are open, smooths them and makes up for camera delay, turns that into pinches, plucks and hand signs, moves each string with a small wave simulation, draws it all on a canvas, and plays piano recordings with the Web Audio API.
- Everything runs in the browser. The camera picture is never uploaded.

There is no build step. To run it locally:

```
python -m http.server 8000
```

Then open http://localhost:8000. The camera needs `localhost` or HTTPS, so opening the file directly will not work.

## Precision mode

The Precision button downloads a larger hand model (45 MB) that corrects the joints MediaPipe finds. It runs on WebGPU, times itself first, and stays off if the graphics chip needs more than 35 ms a picture.

On 138 labelled photos that the model was not trained on, it cut the average joint error by about a quarter and the typical thumb-tip error by about 45%.

## Credits

- Idea: Air String by @alapanx on Instagram, inspired by @yurii17k
- Hand tracking: [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google, Apache License 2.0 (`lib/LICENSE-mediapipe.txt`)
- Precision mode: [RTMPose](https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose) hand model from OpenMMLab's MMPose (Apache License 2.0), converted to 16-bit, run with [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT). Some of its training photos were released for research only, so check that before any commercial use.
- Piano: Salamander Grand Piano V3 by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)
