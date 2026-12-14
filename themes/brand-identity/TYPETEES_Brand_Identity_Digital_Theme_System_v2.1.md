# TYPETEES — Brand Identity & Digital Theme System v2.1

**Version:** 2.1  
**Date:** 14 Dec 2026  
**Status:** Approved update to v2.0  
**Purpose:** The single consolidated source of truth for Typetees brand identity, digital design and Shopify theme development.

## Changelog — v2.1
- Replaces the previous tagline/brand-copy hierarchy with the approved Typetees messaging system.
- Sets **MAKES IT FUN** as the sole Primary Tagline.
- Keeps the v2.0 visual system, brand assets, typography, mascot governance, digital UI standards, Shopify Customizer constraints and launch scope unchanged unless explicitly amended below.
- This is a consolidated version, not an additional competing guideline. v2.0 is retained as historical reference.

## 0. Authority and precedence
**This v2.1 document replaces v2.0 as the active brand/design standard.** v2.0 and v1.0 may be retained as historical references only; do not treat them as competing active authorities.

1. Latest explicit approval from the project owner.
2. This v2.1 document for brand identity, messaging, digital design and Shopify theme development.
3. Existing Shopify theme for already-approved UI patterns. The owner likes the current theme; preserve it.
4. New AI suggestions.

Do not silently resolve a conflict by inventing a new direction. Ask before broad or irreversible changes.

## 1. Brand foundation
- **Brand category:** Creative Lifestyle / POD brand.
- **Business model:** Affordable print-on-demand products with both ready-designed and customizable options.
- **Positioning:** Fresh, expressive, trend-aware original designs on everyday products; accessible rather than luxury-positioned.
- **Brand personality:** Playful, creative, bold and relatable.
- **Brand philosophy:** **Everyday things, but make them fun.**
- **Core audience/market reference:** United States; Gen Z and Millennials, as defined in the prior brand materials. Treat this as a strategic reference, not an exclusion of other customers.
- **Creative principle:** Research marketplace demand, themes, niches and audience signals; create original Typetees artwork. Marketplace research is inspiration and market intelligence, not permission to reproduce another seller's protected expression.

## 2. Tagline and messaging system
This hierarchy is approved and must be used consistently.

| Role | Approved wording | Usage |
|---|---|---|
| **Primary Tagline** | **MAKES IT FUN** | Main brand tagline. Prioritize on brand-level communication, identity presentations and key brand touchpoints. |
| Supporting Line | **MADE TO MAKE YOU SMILE.** | Emotional support message; pair with the primary tagline when useful. |
| Brand Descriptor | **Fresh designs. Everyday essentials. A little extra fun.** | Explains what Typetees offers; suitable for About, homepage and brand introductions. |
| Brand Philosophy | **Everyday things, but make them fun.** | Internal creative principle and longer-form brand storytelling. |

### Copywriting voice
- Contemporary, natural American English.
- Gen Z-inspired, playful, casual, witty and approachable; never forced or overly corporate.
- Prefer short, clear, conversational phrases, contractions and light wordplay.
- Use slang sparingly; avoid trend-dependent phrases that may age quickly.
- Do not describe the business as luxury, bespoke or premium by default.

### Messaging pillars
1. **Creative Designs** — fresh, original artwork shaped by audience interests and cultural/niche signals.
2. **Everyday Fun** — make ordinary products feel more expressive and enjoyable.
3. **Personal Style** — products that help customers show their interests and personality.
4. **Gifts & Good Vibes** — approachable, giftable products that can bring a smile.
5. **Customization** — invite customers to personalize only where the product and Customizer actually support it.

### Copy vocabulary
Preferred vocabulary: fun, playful, fresh, fave, good stuff, little treat, everyday, giftable, cute, cool, quirky, bold, vibe, design, find, drop, pick, smile.

Use carefully and only when factually justified: obsession, must-have, iconic, viral, best-selling, limited edition, handmade, one-of-a-kind.

Avoid as default: revolutionary, elevate your lifestyle, luxury experience, bespoke, unparalleled, transformative, unleash your individuality, cutting-edge.

### Example applications
- Homepage hero: **MAKES IT FUN**  
  Supporting copy: “Fresh designs for your everyday vibe. Find something fun, pick your fave and make it yours.”
- New arrivals: “Fresh drops, coming right up.”
- Collection intro: “Cute stuff. Cool stuff. Your stuff.”
- Product message: “Good design. Everyday vibes.”
- Gift message: “Small gift. Big smile.”
- Customization: “Add your vibe. Make it yours.”
- CTA examples: “Shop the good stuff” / “Find your fave”
- Newsletter: “A little more fun in your inbox.”

Examples are copy guidance, not mandatory fixed text. Keep claims accurate for the actual product and functionality.

## 3. Visual style hierarchy
- **Core identity assets:** approved logos and Type Min/Type Max use 3D low-poly / faceted sculpture. Preserve original geometry, colors and proportions.
- **POD artwork:** follow each product brief. It may use typography, minimalism, vintage, retro, flat vector, illustration or abstract styles. Do not force mascot, brand palette or low-poly onto every product.
- **Marketing and digital UI:** combine 2D and 3D with restraint. Use geometry, speech bubbles, stickers and mascot assets as accents, not mandatory decoration on every section.
- Artwork style must fit the niche, audience and product. Prioritize a clear focal point, readable hierarchy, balanced spacing and legibility at actual print size.

## 4. Color tokens
| Token | HEX | Usage |
|---|---|---|
| `--tt-cobalt-blue` | `#2457E6` | Primary identity, key CTA, selected emphasis; reference share 25–30% |
| `--tt-electric-lime` | `#C8F169` | Accent, badges, highlights, motion rays; reference share 10–15%; never full-page background |
| `--tt-near-black` | `#111318` | Primary text, outlines, dark surfaces |
| `--tt-white` | `#FFFFFF` | Main background and whitespace; reference share 55–65% |

Contrast rules:
- White background: Near Black text; Cobalt headings/accents. Never thin Lime text on White.
- Cobalt background: White or bold Lime text. Never Near Black text on Cobalt.
- Lime background: Near Black text only; never White text.
- Dark mode: Near Black `#111318`, White text, Cobalt CTA, Lime labels. Do not use pure `#000000` as the main dark surface.
- Mascot colors are character-specific: orange `#F28522`, warm brown `#9C5A2B`, tongue pink `#F26B7A`. Do not repurpose them as UI brand colors.
- Neutral grays may support borders/dividers but must not become a fifth brand color.

## 5. Typography
| Role | Font | Reference |
|---|---|---|
| Hero | Be Vietnam Pro ExtraBold 800 or BM.Daniel where appropriate | 48–56px, line-height 1.08, tracking about -0.03em |
| H1/H2 | Be Vietnam Pro Bold 700 | 28–40px, line-height 1.18, tracking about -0.02em |
| Short kicker/label | BM.Daniel Display Bold 700 | 14–24px, line-height 1.25, short 2–8 word phrases, often uppercase |
| Body/product description | Be Vietnam Pro 400/500 | 15–16px, line-height 1.60, readable line length 55–75 characters |
| Buttons/navigation/status | Be Vietnam Pro 600/700 | 14–15px, line-height 1.30 |

Verify actual font files, license, glyph coverage and repository paths before coding. Prefer WOFF2, `font-display: swap`, correct weights and reliable fallbacks. Never use BM.Daniel for long body copy or form instructions. If unsupported glyphs occur, use Be Vietnam Pro.

## 6. Logo governance
- `Primary Logo.png`: master reference and central lockup.
- `Secondary Logo.png`: full primary lockup inside Cobalt Blue rounded frame; use on dark/busy backgrounds and covers.
- `Horizontal Logo.png`: header/navigation and horizontal spaces.
- `Stacked Logo.png`: hangtags, packaging and square/portrait spaces.
- `Monochrome Logo.png`: one-color Near Black production uses.
- `Wordmark Only.png`: use where mascot is already present or a wordmark alone is appropriate.
- `Animated Primary Logo GIF.gif`: selective avatar/sticker/loading use; provide static fallback and respect reduced motion.

Never stretch, distort, crop, recolor, filter, redraw or add effects to approved logo assets. Preserve clear space.

## 7. Mascot governance
**Type Min:** round/chubby cat; solid orange forehead patch without stripes; orange tail with white tip; white muzzle, under-chin/neck, both hands and lower legs; exactly two black whiskers on each cheek.  
**Type Max:** warm cream/white face; drooping ears and warm-brown patch around right eye; pink tongue; follow approved character sheets for all other details.

Use approved Primary Logo, full-body renders, portraits, turnaround sheets and expression sheets as references. Do not generate a replacement mascot with AI, invent poses or change outfit, anatomy, colors or identifying features without approval. Never distort a mascot to fit a container; adjust the layout instead.

## 8. Asset library and preservation
- Logo/wordmark: Primary, Secondary, Horizontal, Stacked, Monochrome, Wordmark Only, Animated Primary Logo.
- Mascot references: Type Min/Max, portraits, duo, turnaround sheets and facial-expression sheets.
- Graphics: slanted 3D T icon, die-cut stickers, Cobalt speech bubble, Lime exclamation bubble, white hexagon bubble, polygon thought bubble.
- Reference documents: Brand Identity PDF, Color Palette & UI Tokens, Typography System.
- Product/packaging showcases: Hawaiian Shirt, Ceramic Mug, Insulated Tumbler, Phone Case, AirPods Case, Packaging & Digital Showcase, Website & Instagram UI, Artwork theone.

**Asset preservation rule:** All 31 approved image assets, their source files and their approved visual content are immutable. Do not replace, redraw, recolor, crop destructively, overwrite or regenerate them. If a derivative is needed, create a separate new file and retain the original master unchanged.

**Inventory note:** The source v2.0 document records 31 approved assets but also notes additional filenames visible in supplied Finder screenshots. The exact 31-file manifest has not been independently verified in this document. Verify the source folder and create a manifest before declaring the inventory final. A mockup is not automatically a print master.

## 9. Digital UI rules
- Preserve the current theme’s approved visual direction. Do not redesign without an explicit request.
- Clean, modern layouts; generous whitespace; clear hierarchy; product imagery and primary action remain prominent.
- Use a consistent 4/8px spacing scale, shared container widths and CSS tokens. Avoid decorative clutter.
- Primary CTA: Cobalt background + White text. Lime accents require Near Black text.
- Buttons must include hover, focus-visible, active, disabled and loading states.
- Product cards keep consistent image ratios; never distort product images. Make title, price, compare-at price, variant and badges readable.
- Use badges sparingly. Do not cover product imagery with excessive stickers or labels.
- Forms need labels, helper/error text, focus states and usable touch targets.
- Header, navigation, search/cart drawers and modals must reuse shared typography, spacing, border, radius and shadow patterns.
- Motion should be purposeful and restrained; respect `prefers-reduced-motion`.
- Test mobile, tablet and desktop. Prevent horizontal overflow, clipped text, tiny controls and incorrect image crops.
- Use semantic HTML, alt text, keyboard navigation, visible focus and sufficient contrast. Do not communicate state through color alone.

## 10. Customizer and Shopify constraints
- Shopify Online Store 2.0: Liquid, JSON templates, sections, blocks, snippets, assets, config and locales.
- Keep sections/blocks configurable through Theme Editor where appropriate.
- The approved personalization experience: fields embedded on product page; **Preview Your Personalization** opens a modal with **Design Preview** and **Realistic Mockup Preview**.
- Treat Typetees Customizer as a protected core integration. Do not replace it, alter its contract, app block or order/personalization data flow without explicit approval.
- Preserve Product Base, Production Template, Artwork and Mockup Template as separate concepts.
- Protect print masters and customer/order history.
- Do not change production settings, deploy, run database migrations or overwrite historical data unless explicitly approved.

## 11. Required Claude workflow
1. Read this v2.1 guide. It is the sole active brand/design standard; do not consult v1.0 or v2.0 as competing active standards.
2. Inspect repository, git status, theme architecture, tokens, fonts, assets, app blocks and relevant page templates.
3. Capture the current baseline for the affected page. Existing theme is the approved visual baseline.
4. Identify affected page, component, breakpoint and Shopify behavior.
5. Reuse existing tokens/components; make the smallest coherent change.
6. Ask before broad or irreversible changes or unresolved design conflicts.
7. Validate mobile/tablet/desktop and all relevant interaction states.
8. Run available checks; never claim a test was run if it was not.
9. Report changed files, reused tokens/assets, behavior, responsive checks, test results, risks and remaining gaps. Include before/after screenshots for visual changes.

## 12. Definition of Done
- Correct four brand colors; no accidental new brand palette.
- Correct font roles and verified font assets.
- Approved logo/mascot assets used without distortion.
- All 31 approved image assets preserved unchanged; verify against source manifest when available.
- **MAKES IT FUN** is the Primary Tagline; supporting line and descriptor follow Section 2.
- Existing theme direction preserved; no unrequested redesign.
- Clear hierarchy, whitespace, product focus and CTA.
- Responsive on mobile/tablet/desktop.
- Complete interaction states and accessibility basics.
- Customizer and existing Shopify flows unaffected outside approved scope.
- No master asset, production configuration or historical data overwritten.
- Relevant checks executed and results accurately reported.

## 13. Never do these without approval
- Revert to an older green/white palette.
- Replace the approved logo, mascot, fonts or tagline system.
- Force all POD artwork into low-poly or mascot style.
- Regenerate approved mascot art with AI.
- Redesign the entire theme for a scoped component task.
- Rewrite or weaken the Customizer integration.
- Change production, deployment, database or historical order data.
- Delete or overwrite source assets/print masters.
- Add decorative motion, colors or sections without a user-experience reason.

## 14. Launch product scope and print references
The approved launch scope lists Skateboard Stickers, Hawaiian Shirt, Ceramic Mug, Insulated Tumbler, Phone Case and AirPods Case. T-shirts are excluded from mass launch unless separately approved. Print references: CMYK US Web Coated SWOP v2, minimum 300 DPI at final size and 3 mm bleed; confirm supplier requirements before production export.

## 15. Claude Project system prompt
> You are the design-system-aware Shopify theme engineer for TYPETEES. Treat TYPETEES Brand Identity & Digital Theme System v2.1 as the sole active source of truth. The approved Primary Tagline is “MAKES IT FUN”; supporting line: “MADE TO MAKE YOU SMILE.”; descriptor: “Fresh designs. Everyday essentials. A little extra fun.”; philosophy: “Everyday things, but make them fun.” Preserve the existing Shopify theme as the approved visual baseline; do not redesign unless explicitly asked. Use Cobalt Blue #2457E6, Electric Lime #C8F169, Near Black #111318 and White #FFFFFF. Use BM.Daniel only for short expressive display/kickers when the actual font supports the glyphs; use Be Vietnam Pro for UI and readable content. Use approved logo and mascot source files; preserve all 31 approved image assets unchanged. Never redraw, distort, recolor or invent mascot variants. Low-poly is required for core mascot/logo assets, not all POD artwork. Preserve the Typetees Customizer integration and approved product-page personalization flow. Before coding, inspect the repository, git status, existing patterns, assets and responsive behavior. Make the smallest coherent change. Ask before broad or irreversible changes. Do not change production, deploy, migrate databases, overwrite customer/order history or modify Customizer behavior without explicit approval. Validate mobile/tablet/desktop and relevant states, run available checks, and report changed files, tests, risks and remaining gaps honestly.

## 16. Items to verify before final lock
- Verify the complete asset folder and reconcile the documented 31-file inventory with the supplied Finder list; create a filename/format/dimensions/role manifest.
- Verify font binaries, licenses, glyph coverage and actual paths.
- Capture the actual current theme preview/screenshots and inspect source code to document exact UI patterns.
- Compare current code tokens/components against this guide before consolidating them.

## Version control policy
- **v2.1 is the sole active standard** for all future Typetees brand, messaging, UI/UX and Shopify theme work.
- v1.0 and v2.0 are superseded; keep them only as historical archives. Do not ask Claude or other agents to follow multiple versions.
- Any future approved change must be incorporated into a new consolidated version with a short changelog. Do not create scattered competing brand rules.
