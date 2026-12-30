# cad2wireframe

Turns a CAD file into a line drawing with a clear background, saved as an SVG or a PNG. It runs in a web browser, and the CAD never leaves the computer.

**Use it at https://wireframe.cad2tools.org.** There is nothing to install, and no account.

## Make a drawing

1. In Onshape, right-click the tab of your part or assembly and choose **Export**. Pick **GLB** at **Medium** resolution. For a whole robot, pick **Coarse**.
2. Drop the file on the page. An STL works too, and so does the zip from Onshape's URDF export, but a GLB gives cleaner lines than an STL.
3. Drag the drawing to turn it, and pick a line style: Geometric, Pencil, Ink, Marker, Drafting or Shaded ink.
4. Click **Save SVG** for shirts, stickers and big posters, or **Save PNG** for slides and documents.

No export handy? Click **Try a sample robot**. The page counts nothing, not even visits.

## Run it on your own computer

You need [Node](https://nodejs.org) 22 or newer. There is nothing to build.

```bash
node scripts/serve.mjs
```

Then open http://localhost:8027.

## What is where

| Folder | What |
| --- | --- |
| `web/` | The whole site, ready to serve as it is |
| `web/engine/` | The drawing engine. It has no page code, so another tool can use it: `readModel`, then `draw`, then `toSVG` |
| `web/worker.js` | Runs the engine away from the page, so the page never freezes |
| `web/shapes.js` | Made-up shapes: the sample robot, the cover and the tests |
| `web/theme.css`, `web/tokens.css`, `web/fonts/` | The shared look of the cad2 tools, copied unchanged from cad2ascope |
| `web/_headers` | Security rules for Cloudflare Pages. The page repeats them, but only these reach the worker |
| `scripts/draw.mjs` | Draws a file from the command line, in every line style |
| `scripts/make-cover.mjs` | Redraws the cover from the sample robot |
| `scripts/make-samples.mjs` | Redraws the small pictures on the line style buttons, in `web/pens/`. Run it after changing a line style |

## Test it

```bash
npm install && npm test
```

The page tests use the Chrome that is already on the computer, without opening a window. On GitHub they also run in Firefox and WebKit, which is Safari's engine. Tests use made-up shapes only. Never commit anyone's CAD.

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
- A round shape and a many-sided one can look the same in a coarse export. Geometric and the others go by how long the straight pieces are, so a very coarse circle can come out with corners.
- Marker leaves out what a thick tip can't draw: small holes, nuts, and lines that run close together.
- In Pencil, Ink and Shaded ink every line is a filled shape, because its width changes. A cutter or plotter may trace both sides of it. Geometric and Marker use a single path for each line. Drafting does too, but goes over long lines a second time.
- Models over 12 million triangles, or 6 million different ones, are refused with a message. In Chrome on an M-series Mac, 11.5 million took about 3 seconds. Slower computers aren't tested.

## How it gets online

Every merge to `main` tests the page in Chrome, Firefox and Safari's engine, then keeps the finished files. The repo behind [cad2tools.org](https://cad2tools.org) checks for a new version a few times a day and publishes it.

## License

The code is under the [MIT license](LICENSE). The fonts and borrowed code have their own licenses, listed in [`web/licenses.txt`](web/licenses.txt).

## AI assistance

cad2wireframe was built by Bill Van Loo using [Claude Code](https://claude.com/claude-code). It is free for anyone to use. Please don't use cad2wireframe if you're uncomfortable using tools built with AI assistance.
