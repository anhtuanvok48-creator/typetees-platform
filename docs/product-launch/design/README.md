# Launch artwork

One folder per product. Each holds:

- `SPEC.md`: concept brief, supplier mapping, artwork spec, personalization zones, production file requirements, open points
- `production/<area>.png`: print master per PrintDoors view, without personalization (upload these)
- `source/<area>.svg`: vector source (fonts referenced by name)
- `mockup-blank.png`: flat product illustration used as the customizer stage
- `preview-<n>.png`: product image with a sample personalization (used as gallery images on the dev store)

`manifest.json` lists every file with its pixel size, DPI and SHA-256.

Rebuild everything from `apps/typetees-customizer`:

```bash
npm run artwork:build
```

```bash
npm run artwork:specs
```

The build needs the BM Daniel TTF at `assets/fonts/BAEMIN FONT/BMDANIEL-Bold.ttf` (not in git).
