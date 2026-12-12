# Font audit: BM Daniel and Be Vietnam Pro

Date: 2026-12-12. Scope: the archive `assets/fonts/BAEMIN FONT.zip` supplied by Ryan, and the UI font Be Vietnam Pro.

## 1. Archive contents

`assets/fonts/BAEMIN FONT.zip` (15,539 bytes, SHA-256 `c6b2aabec44ad6b9dbfea3b121a1013d98c9b2aeded5fd1a593d54c24a406c07`). Integrity test (`unzip -t`): no errors. The ZIP was not modified (hash checked after extraction).

| File | Size | Notes |
|---|---|---|
| `BAEMIN FONT/BMDANIEL-Bold.ttf` | 43,300 B | SHA-256 `510dfc0c…0091c` |
| `BAEMIN FONT/Tải nhiều font Việt hóa khác tại đây.url` | 44 B | Internet shortcut to `https://dafont.vn/` (a font-sharing site), not documentation |

Extracted unchanged, with original names and folder, to `assets/fonts/BAEMIN FONT/`. That folder is git-ignored so the file can never be committed or shipped.

There is **no license file, readme or usage document** in the archive.

## 2. Families, weights, formats

| Family | Style | Weight | Format | Glyphs | Mapped code points |
|---|---|---|---|---|---|
| BM DANIEL | Bold | 700 | TrueType (`glyf`), with GSUB/GPOS | 302 | 289 |

Only one weight exists in the archive. No italic, no other weights, no WOFF/WOFF2.

Font metadata (name table):

- Copyright: "Copyright © 2019 by Rice and Kia Tasbihgou. All rights reserved."
- Designer: Rice and Kia Tasbihgou; manufacturer: Op. Cit. Ibid.; URLs rice-creative.com, opcitibid.xyz
- Version 2.000. No license description (name ID 13) and no license URL (name ID 14).
- OS/2 `fsType` = 0 (installable embedding). This is a technical flag only and does not grant any license.

## 3. License findings

> **Decision 2026-12-12:** after reading these findings, Ryan decided to use BM Daniel anyway (Baemin has exited Vietnam and its local entity has been dissolved; Ryan worked at Baemin). BM Daniel is now the display font. The copyright notice in the font still names Rice and Kia Tasbihgou, so the legal risk below remains; to drop the font, point `roles.display.font` back to `be-vietnam-pro` and run `npm run ds:sync`.

- BM Daniel is the custom brand typeface commissioned by Baemin (Woowa Brothers Vietnam) from Rice Creative in Ho Chi Minh City, used in the Baemin app, ads and rider uniforms. It won Monotype's Type Champions award (2020) and Red Dot Best of the Best (2021).
- The font says "All rights reserved". The archive has no license, and the copy came from a third-party sharing site (dafont.vn), not from the rights holder.
- No public source we found grants personal or commercial use. Other Woowa Brothers Korean fonts (BM Jua, BM Hanna, etc.) are openly licensed, but that does not extend to BM Daniel, which is a separate commissioned work.
- Extra risk beyond copyright: it is a distinctive brand asset of another company, so using it for Typetees display type could create brand confusion with Baemin.

**Original conclusion (before Ryan's decision):** no public source grants commercial use; written permission from the rights holder (Rice / Woowa Brothers Vietnam) would remove the risk.

Sources: [AGI: BM Daniel – typeface for Baemin Vietnam](https://a-g-i.org/design/bm-daniel-typeface-for-baemin-vietnam), [Red Dot: BM Daniel](https://www.red-dot.org/project/bm-daniel-55074), [Vietcetera](https://vietcetera.com/en/dancing-typeface-wins-top-international-prize-for-baemin-food-delivery-app), [Viet Nam News](https://vietnamnews.vn/economy/1084313/baemin-font-wins-international-design-award.html).

## 4. Vietnamese coverage

Checked all 144 precomposed Vietnamese vowels (a ă â e ê i o ô ơ u ư y, upper and lower case, each with no tone plus sắc, huyền, hỏi, ngã, nặng), đ/Đ, ₫, A–Z, 0–9 and common punctuation.

| Font | Missing | Combining marks (U+0300/0301/0303/0309/0323/0302/0306/031B) |
|---|---|---|
| BM DANIEL Bold | none | all present |
| Be Vietnam Pro 400–800 (latin + latin-ext + vietnamese subsets combined) | none | n/a (subsets cover precomposed forms) |

## 5. Web suitability

- **BM Daniel:** complete Vietnamese, GPOS, fsType 0. Converted losslessly to WOFF2 (`packages/typetees-design-system/fonts/bm-daniel/bm-daniel-700-normal.woff2`, 10.9 KB, no subsetting, no glyph changes). The original TTF and ZIP are untouched in `assets/fonts/`.
- **Be Vietnam Pro:** SIL Open Font License 1.1, so self-hosting and bundling in the theme and app are allowed. Vendored as WOFF2 from `@fontsource/be-vietnam-pro` 5.3.1, normal style, weights 400/500/600/700/800, split into latin, latin-ext and vietnamese subsets with `unicode-range`, so a browser only downloads what a page uses. Total 15 files, about 250 KB, roughly 33 KB (latin + vietnamese) for a Vietnamese page in one weight.

## 6. Integration

See `packages/typetees-design-system/README.md`. `tokens/typography.json` is the single source; `npm run ds:sync` writes the fonts and tokens into the theme, the customizer block and the admin app; `npm run ds:check` (part of `npm run check`) fails if they drift.

## 7. Display usage in the redesign (2026-12-12)

- BM Daniel is used only for short uppercase headlines (hero, section titles, wordmark, stat numbers, sticker labels). Body, forms, prices, tables and long Vietnamese copy stay in Be Vietnam Pro.
- Rendering check in Chrome at 375 and 1440 px: every Vietnamese capital renders from the font itself (no fallback glyphs). Capitals with a stacked mark (Ế, Ề, Ể, Ễ, Ệ, Ấ, Ầ, Ẩ, Ẫ, Ậ, Ố…) are drawn with a shorter base letter so the mark fits the line; this is the font's design, not a bug, but it makes words like "ĐỂ", "KẾ", "ẤN" look slightly smaller than their neighbours. Keep headlines short and review new Vietnamese headlines visually.
- Only weight 700 is declared, so browsers never synthesise bold.
