# Studio mockup pilot (not production code)

One-off pilot for Typetees Studio's mockup engine. Nothing here is imported by the app, built, tested or deployed.

- `extract_mug_template.py`: reads a Mockups Design mug PSD (read only) and writes a private template package (flat layers, UV map, template.json).
- `render-mug-mockups.mjs`: renders mockups from those packages with sharp.

Results and workflow: `docs/typetees-studio/MUG_MOCKUP_PILOT.md`.

Never commit template packages or renders made from licensed PSDs: they stay in `brand/mockup-assets/` (git-ignored) or a temp folder.
