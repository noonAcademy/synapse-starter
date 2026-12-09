# Proven Routes on a screen

These are the default screen rules for Synapse apps. A builder may choose another look by
overriding tokens in `client/app/theme.css`; record that choice in their `SPEC.md`.

## 1. Roles, not sampled colours

Use the role whose meaning matches the element. Do not sample a nearby pixel or promote one
colour to several meanings.

| Role | Light | Dark | Screen use |
|---|---|---|---|
| Page | `#F8F8F7` | `#16181D` | page ground |
| Card / raised | `#FFFFFF` | `#2A2D35` / `#3A3E47` | cards and floating surfaces |
| Main ink | `#26282E` | `#F1EBDD` | headings and body |
| Primary | `#5FD3A8` | `#5FD3A8` | one main action |
| Text action | `#17754E` | `#5FD3A8` | non-filled actions |
| Link | `#2D6AC1` | `#85B3F7` | navigation and inline links |
| Next tint | `#F4E4DA` | `#2E211D` | next-step surface only |
| Next mark | `#AC583C` | `#C46A4B` | next-step icon/indicator |
| Next text | `#8D4128` | `#E3B49C` | text on the next tint |

The Next roles are deliberately independent. Terracotta does not mean danger, generic accent or
primary action. Labels and icons may use all semantic colours when their meanings are explicit.

Status source hues remain useful for dots, icons and borders. They are not automatically safe
small text on their tint: use `*-ink` for text. For example source warning `#A56800` on
`#FCF4DC` is below 4.5:1, and source success is on the AA boundary; the deeper light-mode text
roles remove ambiguity. Always show a status word, never colour alone.

## 2. Shape and depth

- Cards/panels: 22px, 1px semantic border, layered `shadow-card`.
- Sheets/dialogs: 24px; tiles: 12px; inputs/tags: 8px.
- Buttons and chips are pills. Large/medium are 40px high; small/extra-small are 32px.
- Use `shadow-raised` for compact elevated controls and `shadow-overlay` for menus/popovers.
- Keep layouts calm: no decorative gradients, glass, accent edge bars or arbitrary shadows.

## 3. Type and density

IBM Plex Sans Arabic is the single family for English, Arabic and mixed text. Titles may use
`font-display`, but that utility resolves to the same family for compatibility. Use the shared
display/title/body/caption scale and the 8-point spacing rhythm. Tables use tabular figures.

Arabic gets a taller line height and no letter-spacing. Keep Latin IDs, emails and filenames in
`<bdi>`. Use logical layout properties and locale-aware number/date formatters.

## 4. Cards, actions and navigation

A premium card has one idea, clear hierarchy, border and shared shadow. Prefer a tappable card
with a chevron over a row of text buttons when it represents one destination. The filled green
button is the main action; secondary actions are text, outline or quiet surfaces. Rare actions
belong behind an accessible icon control.

Primary-page headers may carry `HeaderFacets` behind their content. The three planes remain in
the top band, mirror in RTL, and never intercept a pointer or appear in the accessibility tree.

## 5. Icons and imagery

`lucide-react` is the only functional icon source. Keep its visual weight consistent, label every
icon-only control, and retain a visible focus state. Directional icons mirror in RTL. Decorative
or ad-hoc iconography is not part of the system; do not use an icon set as artwork or bullets.

Use real, approved product imagery only when the app actually needs imagery. Do not revive the
retired character/doodle asset pack or copy private Drive artwork into the public template.

## 6. States

- Loading: skeletons shaped like the content, not a spinner or a bare word.
- API error: a concise explanation plus a Retry action.
- Empty/no-results: an icon-led card with text; keep relevant filters visible.
- Disabled: visually distinct and genuinely disabled.
- Save success: update immediately and close the dialog without a reload.

Distinct states must remain distinct. "Not connected", "request failed", "no data" and
"misconfigured column" do not collapse into one generic empty message.

## 7. Charts

`ChartBlock` reads six categorical tokens ordered for distinction: blue, orange, mauve, purple,
olive and green. Every series reaches 3:1 on its card in both modes. Semantic status colours are
never chart series. Keep labels and the accessible table; above six series, prefer a table or
small multiples. Mirror category order and the value axis in RTL.

## 8. Contrast

Normal text needs 4.5:1; large text and non-text indicators need 3:1. Measure the composed pair,
including alpha text over the actual surface. Never assume a token name proves contrast.
Readable hints, captions, timestamps and help use `text-ink-muted`. Reserve `text-ink-faint` for
disabled or nonessential decorative text, never active copy.

Known safe intentions:

- `text-ink`, `text-ink-muted`, `text-primary-ink`, `text-link`, `text-next-ink` on page/card.
- `text-on-primary` on both normal and pressed green actions.
- `text-*-ink` on its matching `bg-*-surface`.
- `text-next-mark` at 3:1 and `text-next-ink` at 4.5:1 on `bg-next-surface`.

## 9. Checklist

- [ ] Surface, card, text and border roles work in light and dark.
- [ ] Main action is Noon green; Next uses its dedicated terracotta roles.
- [ ] Cards use 22px radius and the shared layered shadow.
- [ ] Functional icons come from Lucide and have accessible names.
- [ ] Loading, error/Retry, empty, focus and disabled states are present.
- [ ] Header facets stay decorative and mirror in RTL.
- [ ] No old palette, old fonts, old illustration pack, decorative gradient or raw colour.
- [ ] Phone/tablet/desktop, RTL/LTR and long-content overflow were inspected.
