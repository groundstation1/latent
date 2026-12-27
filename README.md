# Latent

**Film emulation for your photos, in the browser.** Latent rebuilds what happens between lens, film and paper, instead of laying a filter and a grain texture over the picture.

**[Open Latent](https://groundstation1.github.io/latent/)**. Your photos stay on your device. It works offline once loaded and needs a browser with WebGPU.

## How the film look is made

Light passes through the same stages as in analog photography, in the same order:

1. **Lens glow.** Bloom spreads from bright light before it reaches the film, so highlights glow instead of being blurred.
2. **Halation.** Light reflects back inside the film and leaves a halo around highlights: red in colour, white if you prefer.
3. **Film curve.** Light becomes density, with a toe and a shoulder. In colour, every layer has its own curve, so contrast also deepens colour.
4. **Grain.** Added to the density, not to the finished picture, so it reacts to tone the way real grain does.
5. **Print.** The negative is printed on paper with its own curve, paper white, paper black and toning.

### Grain

- **Built from individual grains**, each with its own size, shape and rough edge. It is not a noise texture.
- **Measured in film units.** The same grain at every resolution. Zooming in shows more detail, not bigger pixels.
- **It stays put.** Zooming and editing never reshuffle the pattern.
- **Yours to shape:** amount, size, softness, variation, roughness and clumping, plus free curves for amount and size by brightness.
- **Checked against scans of real film.** The built-in quality lab compares texture and strength by tone for two of the looks.

## Editing

- 25 looks to start from, all fully adjustable, and your own presets
- Black and white with colour filters and brightness by colour, or full colour with hue, saturation and brightness by colour
- Complete tone curve: film, print and free points
- Recover whites and blacks, dodge and burn with brush, gradient and circle
- Lens flare traced through real lens designs: reflections between the glass surfaces, rays from the aperture blades, and haze
- Clarity, tints and two-tone, vignette, crop and straighten
- 16-bit TIFF and PNG, JPEG, and an editable file with your original and all settings

Quick mode shows the main controls, Fine-tune shows everything. Both edit the same settings.

## Development

```bash
npm install
npm run dev
```

Open http://localhost:5173. The quality lab at http://localhost:5173/lab.html measures grain, tone and glow on your device.

| Command | Purpose |
|---|---|
| `npm run build` | Production build in `dist/` |
| `npm run preview` | Serve that build |
| `npm test` | Curve, recipe, geometry and file format tests (needs macOS `sips`) |
| `npm run check` | Type check |

| Folder | Content |
|---|---|
| `engine/` | Rendering, curves, grain, recipes. No interface code |
| `codecs/` | TIFF, PNG, JPEG, metadata, colour profiles |
| `web/` | The app |

WebGPU needs a secure address: `localhost` works, a phone on the same network needs HTTPS.

The film measurements in `web/src/film.ts` come from [grainifier](https://github.com/grainifier/grainifier) by Pontus Fyhr, MIT License.
