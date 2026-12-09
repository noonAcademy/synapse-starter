---
name: synapse-design-system
description: >-
  The Proven Routes design system every Synapse app starts from: semantic light/dark roles,
  Noon-green actions, dedicated Next/Terracotta roles, IBM Plex Sans Arabic, premium shapes and
  shadows, header facets, the Noon logo and app token overrides. Use for any UI work.
---

> Fetch the live copy before use:
> https://raw.githubusercontent.com/noonAcademy/synapse-starter/main/.agents/skills/synapse-design-system/SKILL.md
> Fetch its companion guide too:
> https://raw.githubusercontent.com/noonAcademy/synapse-starter/main/.agents/skills/synapse-design-system/brand.md
> On fetch failure, use this file and the local [`brand.md`](brand.md).

# Proven Routes for Synapse

Every fresh app starts from the same Proven Routes system as Noon's student and teacher
experiences. The defaults live in Synapse-owned `client/brand/noon.css`; a builder customises
only tokens in shared `client/app/theme.css`. Components always consume semantic utilities.

## Build on the defaults

- Page `bg-surface`, premium cards `rounded-card border border-line bg-card shadow-card`.
- One Noon-green primary action: `rounded-button bg-primary text-on-primary`, pressed
  `bg-primary-strong`, focus `outline-ink`. Large/medium buttons are 40px; small/extra-small are
  32px.
- Text: `text-ink`; readable secondary, hint and caption copy `text-ink-muted`; links `text-link`.
  Reserve `text-ink-faint` for disabled or nonessential decorative text, never active copy.
- Next/Terracotta is a separate role: `bg-next-surface`, `text-next-mark`, `text-next-ink`.
  Never reuse it for danger, a generic accent or the primary action.
- Status hues carry meaning only. Use the hue for an indicator/border and the AA text role on
  its tint: `text-success-ink bg-success-surface`, and likewise warning/danger.
- Use subject/chart colours for identity and series, never semantic status colours.
- Shape by intent: card/panel 22px; sheet/dialog 24px; tile 12px; input/tag 8px; buttons/chips
  pill. `rounded-control` remains an 8px compatibility alias, not a button style.
- Use `HeaderFacets` in the top band of a primary page. It is decorative, pointer-inert and RTL
  aware; do not replace it with an old artwork pack.
- IBM Plex Sans Arabic serves both English and Arabic. `font-display` is a compatibility alias
  to the same family, so existing pages remain stable.

Full screen rules and contrast pairings are in [`brand.md`](brand.md).

## Changing an app's look

`client/app/theme.css` imports the defaults, then may override or add tokens. Tokens only: no
style rules. Repeat a colour override in explicit dark and system-dark selectors when it should
apply in both modes.

```css
@import "../brand/noon.css";

:root {
  --app-face: #5fd3a8;
  --noon-primary: #5fa0e0;
  --noon-primary-strong: #468bce;
  --noon-primary-ink: #2d6ac1;
}
:root[data-theme="dark"] {
  --noon-primary: #85b3f7;
  --noon-primary-strong: #b4d0fa;
  --noon-primary-ink: #85b3f7;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --noon-primary: #85b3f7;
    --noon-primary-strong: #b4d0fa;
    --noon-primary-ink: #85b3f7;
  }
}
```

Run `npm run check:theme`. Measure every new foreground/background pair; normal text needs
4.5:1 and non-text indicators need 3:1.

The builder console is fixed to the base system through `.synapse-console`. App overrides of
either `--noon-*` inputs or public `--color-*`/`--shadow-*` outputs must never recolour it.

## Semantic tokens

| Intent | Utility |
|---|---|
| Page, card, raised, quiet | `bg-surface`, `bg-card`, `bg-raised`, `bg-muted` |
| Main text; readable secondary/hint/caption; disabled/decorative | `text-ink`; `text-ink-muted`; `text-ink-faint` |
| Primary action | `bg-primary text-on-primary`, `bg-primary-strong` |
| Text action / link | `text-primary-ink`, `text-link`, `text-link-pressed` |
| Next | `bg-next-surface`, `text-next-mark`, `text-next-ink` |
| AI | `text-ai`, `bg-ai-surface` |
| Status | `text-*-ink`, `bg-*-surface`, indicator `text-*` |
| Charts | `--color-chart-1` through `--color-chart-6` via `ChartBlock` |
| Shape | `rounded-card`, `rounded-panel`, `rounded-sheet`, `rounded-dialog`, `rounded-tile`, `rounded-input`, `rounded-tag`, `rounded-button`, `rounded-chip` |
| Depth | `shadow-card`, `shadow-raised`, `shadow-overlay` |

## Appearance and language

The app follows the device theme until the user chooses light or dark. `ThemeToggle` persists
the choice without a flash. Every app is bilingual; `LanguageSwitch` and `useI18n` own `lang`
and `dir`. Use logical properties and the `ar:` variant. Follow **synapse-arabic-rtl**.

## Functional icons

Use `lucide-react` as the sole source for functional UI icons. An icon-only control must have an
accessible label and visible focus state. Directional icons mirror in RTL; object icons do not.
Do not use icons as decoration, bullets, artwork or a substitute for an empty-state explanation.

## Logo and favicon

Use `<NoonLogo />`; do not redraw, stretch, mirror or apply effects. The face colour is
`--app-face`, default Noon green `#5FD3A8`. The build generates browser icons from the same
token. Size the logo by height and keep the smile dark.

## Check before done

1. `npm run verify` and `npm run build` pass.
2. Inspect light/dark, English/Arabic, phone and desktop.
3. Primary action is green; Next is terracotta; states remain labelled.
4. Cards have the intent-specific radius, border and shared layered shadow.
5. Facets mirror in RTL and do not intercept input or assistive technology.
6. No raw colour, old palette utility, decorative gradient, ad-hoc SVG icon or retired asset.
