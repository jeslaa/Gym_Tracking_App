# Gymlogg design system — roadmap 1.1

Gymlogg is a mobile-first tool for serious strength training: **advanced analytics, effortless tracking**. Preserve the existing dark identity and do not redesign a view just to make its CSS uniform. The UI is Swedish and English. New components use the same semantic design primitives, not another palette or duplicated style layer.

## Single source of truth

- `styles.css`, first `:root`: the `--gl-*` design primitives. Each has one global definition. Existing `--bg`, `--panel`, `--lime`, `--radius` and other aliases still resolve to their original effective values; do not make a new global theme or change an alias locally. Historic component rules stay in their current order until their own visual regression is checked.
- `actions.css`: semantic action classes (`btn-primary`, `btn-edit`, `btn-danger`, `btn-ghost`) and their `--btn-*` text, background and border tokens. Legacy selector mappings are retained. Apply a class in markup when adding a button, not CSS that matches translated text. Keep this layer's precedence over old `!important` rules.
- `mobile.css` and feature-specific CSS: existing responsive/component geometry. Intentional tints, chart series, Garmin metric colors, state colors and different radius tiers are retained. Do not copy a feature-specific color to a global action. The component-level `.p2v` values are intentionally scoped; use `--gl-*` for the global palette.

## Palette

| Role | Token | Value | Use |
|---|---|---|---|
| Background | `--gl-bg` | `#090a09` | App canvas |
| Panel | `--gl-panel` | `#141613` | Flat card, dialog, overview |
| Inset | `--gl-inset` | `#1a1d17` | Inputs and inset sections |
| Border | `--gl-line` | `#282b24` | Panel divider |
| Strong border | `--gl-line-strong` | `#34382e` | Visible boundary |
| Text | `--gl-text` | `#f3f5ef` | Title and actual numeric result |
| Muted | `--gl-muted` | `#a2a79c` | Secondary labels/metadata |
| Faint | `--gl-faint` | `#777e6f` | Nonessential hint, not primary text |
| Primary | `--gl-primary` | `#b7ef45` | Start, log, add, save; active selection |
| Primary text | `--gl-primary-text` | `#18210b` | On lime |
| Edit | `--gl-edit` | `#90b7ff` | Edit/pen, with blue tint |
| Danger | `--gl-danger` | `#ff9d8a` | Delete/remove, with danger tint on mobile |

Use the action tokens rather than raw palette values for buttons. Ghost uses its existing neutral `--btn-ghost-*` palette. Blue is an edit action or explicit chart series, not a second primary action. Red is a destructive action or a clearly identified analytical delta; it must not portray measured weight or recovery as intrinsically bad. Lime is not a coating on every control. Avoid shadows/glow; the existing subtle canvas/hero gradients remain.

## Typography and density

Default reference font is the existing system/Inter/Roboto stack. Preserve the approved exercise and graph hierarchy. `--gl-font-title` 25 px, `--gl-font-section` 17 px, `--gl-font-body` 14 px, `--gl-font-secondary` 12 px and `--gl-font-meta` 11 px; `--gl-font-input` 16 px for normal editable numeric inputs. Specific hero/metric typography can be larger if it improves reading. Labels and metadata must be visible, not all caps unless an existing short set label/eyebrow. Use tabular numerals for measurable results, allow long user names and translated copy to wrap. Never introduce a new UI text at 9–10 px. Tiny SVG axis labels require individual legibility checks and are not a reason to shrink all text.

## Spacing and corners

The existing mobile gutter is `--gl-gutter` 18 px, normal section gap `--gl-gap` 12 px. Use the existing 4/6/8/10/12/14/16/18 spacing scale where appropriate. Radius follows visual hierarchy, not one universal roundness:

- `--gl-radius-panel` 18: hero/large panel.
- `--gl-radius-card` 14: list card, disclosure, compact panel.
- `--gl-radius-action` 13: normal action button.
- `--gl-radius-field` 12: input, search, segmented control.
- `--gl-radius-icon` 11: icon plate.
- `--gl-radius-compact` 10: compact controls, stepper, timer.
- `--gl-radius-pill` 20 or truly circular/pill (50%/999px) when shape warrants it. A circle is square, not merely rounded.

Do not change existing, approved sizes just because the written scale offers an alternative. New cards are flat, one thin border, grouping via spacing. Do not nest cards with repeated titles or duplicate metrics.

## Component contracts

| Component | Contract |
|---|---|
| Primary action | `btn-primary`, visible lime fill and dark text. Aim for one main action in each local task. Standard control `--gl-control` 48 px, never below `--gl-touch` 44 px when interactive. |
| Supporting workout action | In an active workout, the timer start, add/replace exercise, add set, and non-next log buttons use the same lime hue with a tinted background and border. Keep next exercise and final save solid, not more than one filled action for a row/task. Same labels, actions and touch targets. |
| Edit action | `btn-edit`, blue text and subtle tinted background/border. Edit icons use the same color. |
| Destructive action | `btn-danger`, visible red immediately, not hover-only. Confirmation/undo behaviors are data logic, not CSS. |
| Cancel/close/secondary action | `btn-ghost`, neutral visible fill/border, same target size. Do not style navigation tabs as destructive/primary actions. |
| Buttons/icons | 44×44 px minimum target for an independent action. Icon plates and decorative chevrons may be smaller inside a larger action. Grid-centered symmetric SVG with explicit `width`, `height`, `flex`, `display:block`, `margin:0`, `fill:none`, `stroke:currentColor` where appropriate. Preserve icon artwork and open/closed rotation. |
| Forms | Visible labels, dark inset fields, consistent focus/invalid styles, `inputmode="decimal"` or `numeric` as appropriate. No autofocus that opens the phone keyboard. Optional data stays optional. |
| Disclosure/navigation | Whole header or row is the actionable target; use actual semantic expanded/current state plus centered chevron, not color alone. Compact overview, deeper page for extensive data (no extra navigation if unnecessary). |
| Cards/graphs | Show the essential observed value first, period/context/coverage next. Existing approved graphs keep their format, legend and selection; use raw values and explicitly label derived measurements. Do not assign a chart color an action meaning. |
| Dialog/toast | Stable title and action order, keyboard focus returns to trigger; respect reduced motion. Show saved/undone status without covering the next critical action. Do not introduce data-handling changes in a design PR. |

## Known exceptions and staged roadmap work

The legacy v149–v151 set grid used 26–40 px horizontal stepper targets, 42 px height and 33 px RIR selector. Roadmap 1.3 uses approved responsive layouts instead of blanket sizing: 44 px controls, stacked weight/reps on very narrow screens, and independent set/rest controls (v164 removes the set-completion checkmark). Template removal stays before the title, reorder is separated to the far edge. Do not silently change draft semantics, weight rounding or field logic. Older CSS overrides are migrated incrementally. Physical Android/iOS keyboard and one-handed reach tests remain separate from browser-emulated geometry.

## Verification checklist for every subsequent component

1. Check current main and the existing component; use shared tokens and semantic classes, no label matching or new global override.
2. Test SV/EN at 320/360/390/430 px with short/long user text, empty and populated data; no unexpected horizontal scroll, clipping, overlap or auto-open keyboard. Inspect actual geometry, not only declared CSS; check chevrons and icon alignment.
3. For major changes, present prototype before editing. Preserve original graph and statistics where approved. Do not add information without a decision it enables.
4. Test data and existing behavior unchanged, version/cache bump for client changes, push via PR with required CI, verify actual deployed assets. No direct push to main, no schema/secrets or paid dependencies in a design task.

### 1.1 scope record

Consolidated the eight unconditional `:root` rules into one effective theme, with legacy variables preserved; exposed stable palette, typography, spacing, radius and touch/control primitives; connected semantic action colors and repeated exact palette values in the shared styles and mobile CSS. Feature-specific stylesheets remain byte-for-byte unchanged in this phase; their existing literal values still match the approved palette and can be migrated when each component is worked on. No geometry value or color changed intentionally. No application logic changed except the cache/app version. `.github/ci/design-system-ui.cjs` protects the root contract and visible action semantics. The full physical mobile test and any larger layout correction belong to 1.2–1.3.

### 1.2 scope record

Approved before/after prototypes refine only the active workout and quick-log hierarchy. Preserve the sticky rest clock, all modes and presets, data inputs, references, RIR, optional rest and support buttons; reduce unused vertical spacing and use toned lime for supporting workout actions. The next exercise and save controls retain solid lime, edit stays blue and deletion red. At <=370 px keep existing numeric font sizes to avoid clipping. The set row model, small legacy stepper/RIR targets and save semantics remain for separate approved phases 1.3 and 2.1–2.6.

### 1.3 scope record

Approved pass-template B and set-log A. All frequent independent controls in the audited mobile views use measured 44 px touch targets, including the 320 px layout. Keep the red remove action away from reordered and numbered set controls. The 320 px template weekday selector wraps onto two lines; reordering remains on the opposite edge. The inline log and historical editor follow the same target sizes, with a stacked layout at narrow widths. Initial focus stays on a non-input heading/control when creating/editing an exercise, template, historical workout or adding a set. No history, draft, timer, calculation, account or sync semantics changed. The 1.3 browser matrix covers guest and account surfaces, populated and empty states, sticky timer at short viewport heights and long translated/user-created names; physical-device checks remain.

### 1.4 scope record

Confirm successful local persistence, never a mere tap. Keep the existing draft-complete row and final workout confirmation; short optional haptics follow successful workout/draft/cardio saves and respect reduced motion. A failed save stays in the active form with retry available; keep its message/Undo above rather than over the actions. Removing an exercise from an unsaved template can be undone in that editor, restoring its position and set target without changing other draft inputs. A single historical log is restored only if its ID and exercise/date are still unused. Compound exercise/template deletions can only be undone against their unchanged post-deletion model with no intervening local write; otherwise explain that the data changed. A failed undo restores the pre-undo in-memory state. Existing confirmations and separate deletion history remain. Do not add mandatory taps, change storage/schema/sync behavior, or promise physical vibration where unavailable. Browser-emulated haptics verify API invocation, not physical hardware.

### Compact workout quick log (2.1)
- Preserve editable weight/reps, direct 44px steppers, previous recorded values and optional RIR. Never fill current RIR from previous history.
- Set number opens optional actual rest and removal; removal stays separated from the normal log controls. Notes and exercise-wide legacy RIR are behind a disclosure, with the permanent note visibly previewed.
- In an active template, every valid filled set stages on explicit Save and next/Save exercise; blank placeholders are omitted and partial/invalid rows block saving. No set-completion checkmarks or marked-set counter remain. Stopwatch/timer are started manually. Final Save workout still commits all staged exercises. Standalone/history editors retain their original explicit-save semantics.

### Individual weight steps (2.2)
The optional weight step in the exercise editor uses the existing form control and locale-specific decimal placeholder. Blank uses 2.5 kg. The same direct 44px +/- controls apply the exercise's value; manual weight input and saved history are never rounded by the steppers. No added controls in the logging flow. The configured increment is account-synced exercise metadata, not a workout set or recommended progression.

### Template authoring and duplication (2.5)
Use the existing editor header for the secondary (ghost) Duplicate action, and a tinted supportive + New exercise action in the selected-exercise section. The inline exercise form is a draft within the template and its Add action is the only active primary control until closed; the template save/cancel buttons are temporarily disabled. New exercises enter the library only with a successful template save. Copies get distinct IDs, no workout history; template copies preserve ordered exercise references and local set targets, not schedules or cardio associations by default. Exercise copies preserve form metadata and the permanent note without changing the source. Keep all normal touch targets 44px and focus on headings, not inputs.

### Active workout recovery (2.6)
Keep the existing compact log, stopwatch/timer and set controls. A local draft status is inline and readable; Resume returns to the exact pending exercise, no keyboard opens automatically. Discarding dirty editor changes requires explicit confirmation, closing/navigating preserves them; final Save workout remains the only commit to training history and cloud. Preserve full filled-row validation and original data on failed writes.

### Comparable performance (3.1)
Preserve the approved exercise progression group/row layout, graph styling and statistics disclosure. A confirmed match shows the actual raw change; no reliable prior match uses neutral text and explains why when expanded. Chart footer has one compact, 44 px disclosure row with measured comparison coverage; excluded raw observations and reasons are visible on expansion and remain in history. Per-set progression explains the comparison context and any skipped logs in plain language. No new required input fields or automatic coaching.

### Active workout editing and no redundant controls (v164)

Reuse the existing active-workout exercise editor. The blue Edit workout action opens Add / Swap / Remove, with the destructive red action isolated inside the dialog. Removal is limited to this session draft; template and older history are never changed. Confirm before discarding a staged or edited exercise. An empty active session must remain empty after reload and accept new exercises. Do not retain duplicate actions or statistics that do not solve an actual user task.

### User-authored next-weight reminder (v165)

One optional checkbox below the working sets records the lifter's own intention to increase weight next time. The next log for the same stable exercise shows a small lime statement only when its latest earlier saved log was explicitly marked. The checkbox for a new log starts unchecked, and an existing log/draft displays its own saved value; the reminder is not permission to change weight automatically. No duplicated chart, PR, timer start, automatic progression calculation or extra navigation. The same-value log saving and active session draft rules remain unchanged. Preserve both languages and 44px touch targets.
