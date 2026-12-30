# cad2wireframe

Turns a CAD file into a line drawing with a clear background, saved as an SVG or a PNG. It runs in a web browser, and the CAD never leaves the computer.

## Try it

You need [Node](https://nodejs.org) 22 or newer. There is nothing to build.

```bash
node scripts/serve.mjs
```

Then open http://localhost:8027.

It opens a GLB, an STL, or the zip from Onshape's URDF export.

## What is where

| Folder | What |
| --- | --- |
| `web/` | The whole site, ready to serve as it is |
| `web/engine/` | The drawing engine. It has no page code, so another tool can use it: `readModel`, then `draw`, then `toSVG` |
| `web/worker.js` | Runs the engine away from the page, so the page never freezes |
| `web/shapes.js` | Made-up shapes: the sample robot, the cover and the tests |
| `web/theme.css`, `web/tokens.css`, `web/fonts/` | The shared look of the cad2 tools, copied unchanged from cad2ascope |
| `web/_headers` | Security rules for Cloudflare Pages. The page repeats them, but only these reach the worker |
| `scripts/draw.mjs` | Draws a file from the command line |
| `scripts/make-cover.mjs` | Redraws the cover from the sample robot |

## Test it

```bash
npm install && npm test
```

The page tests use the Chrome that is already on the computer, without opening a window. Tests use made-up shapes only. Never commit anyone's CAD.

## How it draws

1. It finds each part's edges. Onshape writes every CAD face separately, so a line goes where two faces meet at 20 degrees or more. An STL has no faces, so its edges are guessed from angles of 32 degrees or more.
2. It makes a depth picture of the model, 4,000 pixels on the longer side: how far away the nearest surface is at each pixel.
3. It walks along every line and compares it with the depth picture, to see what is hidden.
4. It drops what would be a smudge: lines on top of each other, lettering too small to read, and hidden lines where there are already many.
5. A line style (`web/engine/pens.js`) turns the finished lines into pencil, ink and so on. It only redraws the lines, so it's quick. What looks random comes from fixed numbers, so the same drawing always comes out the same.

## Known limits

- The drawing isn't to scale. For cutting parts, use Onshape's own drawings.
- Where two solids cut into each other, there is no line along the cut.
- Lettering is found by its shape. It takes three or more letters on one face, so a shorter logo can still leave marks.
- Motor caps with many small steps still get a few loose ticks.
- Geometric rounds off blunt corners between long straight edges, such as on a 12-sided plate. The other line styles don't.
- Models over 12 million triangles, or 6 million different ones, are refused with a message. In Chrome on an M-series Mac, 11.5 million took about 3 seconds. Slower computers aren't tested.

## How it gets online

Every merge to `main` tests the page in Chrome, Firefox and Safari's engine, then keeps the finished files. The repo behind [cad2tools.org](https://cad2tools.org) checks for a new version every 2 hours and publishes it.

## License

The code is under the [MIT license](LICENSE). The fonts and borrowed code have their own licenses, listed in [`web/licenses.txt`](web/licenses.txt).
