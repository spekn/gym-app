# Workout templates

Copy `full-body.json` to a new JSON file to define another workout.

- Give each workout a unique, stable `id` and a display `name`.
- List exercises in the order they should appear.
- Each object in `sets` represents one set. Add or remove objects to change the starting set count; keep at least one set per exercise.
- `reps` is a whole number from 1 to 1000. For single-leg exercises, it means reps per side.
- `weight` is in kilograms, from 0 to 2000, with up to two decimal places. Use 0 for bodyweight or as an unconfigured starting value.
- The sample uses 10 reps and 0 kg as editable placeholders, not a prescribed training load.
- Templates contain starting values only. Completion and session history belong in saved app data.

Optional flags on an exercise: `"seconds": true` counts `reps` as seconds held, `"perSide": true` labels the count as per side, and `"noWeight": true` hides the kg field. Alternatives take over these flags unless they are objects that set their own.

The top-bar selector loads Day A, B, and C (flexibility block) and Full Body, Upper, and Lower (strength block). Each workout retains its own edited sets and completion state in browser storage. The last selected workout is restored on reopening.

Serve the repository through GitHub Pages or a local HTTP server (`python -m http.server 8000` from the repository folder). Opening `index.html` directly cannot fetch JSON templates.

To register another template, add an option to `#workout-select` in `index.html` with its ID as the value. The app loads `workouts/<id>.json`. Keep IDs stable so saved workout data remains associated with the correct template.


## Exercise editing, order, and alternatives

Tap an exercise name to open or close it. **How to** under the sets shows instructions and pictures. The three-dot menu holds History, Switch exercise, Rename, Move up or down, and Remove exercise. Names, order, and added or removed exercises save separately for each workout on the current browser/device, without changing the template files.

**+ Add exercise** below the list offers the exercises removed from this workout, those of the other workouts, and everything in the history. Typing a name that isn't listed creates a new exercise, optionally held in seconds, per side, or without weight. Adding and removing last until changed back and never touch finished workouts. A workout keeps at least one exercise. An added exercise is saved with `added: true` and its own definition.

An exercise added to a template later does not appear by itself in a workout that is already saved on a device; it is offered under **+ Add exercise**. Removing one from a template makes saved values for that workout unreadable (they are protected, not overwritten).

Add an optional `alternatives` list to an exercise:

```json
{
  "id": "squat",
  "name": "Goblet squat",
  "alternatives": ["Dumbbell front squat", "Kettlebell goblet squat"],
  "sets": [{ "reps": 10, "weight": 0 }]
}
```

**Switch exercise** appears in the three-dot menu when there is something to switch to: the alternatives, or the original exercise after a rename. Selecting one changes the name and guide, loads its latest completed sets (or template values if it has no history), and clears completion. **Undo** restores the previous exercise and its ticks. Names may also be written as objects such as `{ "name": "Dumbbell front squat" }`.

An optional exercise `id` must be unique within the workout and remain stable when editing templates. Without IDs, identity follows the exercise's original template position; changing template order later can associate old edits with different exercises. Set stable IDs before reorganizing template definitions. Saved data from the previous app version is migrated when the template still matches; unreadable data is protected rather than overwritten.


## Sessions and history

- **Start workout** creates a dated session. The last workout in which an exercise was ticked supplies its sets, reps, and weight, including any sets that were skipped that day. Numbers changed before Start are used instead. Other template or undated legacy values remain the starting point when there is no finished history. Completion starts unchecked.
- **Note** under the sets saves a short text with the exercise, such as a band colour (`note`, up to 200 characters). It is archived with the workout, copied to the next one, and shown in History and in the exercise's Progress details.
- **Finish workout** archives a snapshot, with a confirmation that says how many sets are ticked. At least one completed set is required. Incomplete sets are excluded from history and progress. **Discard workout**, under Backup and more, removes the active session without touching history.
- Changing a weight also changes later unticked sets that held the same old weight. **− Set** removes the last set and can be undone. A finished exercise folds once a set in another exercise is ticked. Editing a new session never alters archived sessions.
- Unfinished sessions resume after closing/reopening, including order, names, values, and completion. Different workouts can have separate unfinished sessions.
- The three-dot menu's **History** shows completed sets from finished sessions, newest first. During a workout, **Use** copies a history entry to the exercise and clears completion; it can be undone.
- History and prefilled values are matched by exercise name, across workouts. A renamed exercise shows the history logged in the same slot under its old name until it has completed sets of its own. `exerciseId` stays unchanged when renaming. Exercise `id` identifies its position/slot in the workout and must also stay stable if supplied. Existing generated slot IDs are retained during migration.
- Alternatives can be strings, or objects with a stable history ID: `{ "id": "exercise-cable-kickbacks", "name": "Cable kickbacks" }`. Each alternative has its own history, matched by name.
- **Export backup** downloads a JSON backup of finished sessions, active sessions, workout presets, and available legacy values. **Import backup** validates the file and, after confirmation, replaces current stored training data. Export first to keep a copy before importing. Invalid files leave existing data untouched.
- Everything stays in this browser/device's localStorage, under `form-training-v1`. There is no server sync. Clearing site data removes it. Legacy `form-workout-*-v2` values remain untouched and supply starting values when upgrading; no historical dates are invented.

## Progress page

`progress.html` reads finished sessions on this device and never changes them. **View a backup file** shows an exported backup without importing it.

- Strength score is the best ticked set: weight × (1 + reps ÷ 30). Total load is reps × weight over ticked sets. Changes within 5% count as no real change, and extra load only counts if strength held.
- Strength per week is the total change divided by the weeks between the compared workouts, and needs at least two weeks. A body part's rate is the median of its exercises' weekly rates.
- Exercises are grouped by visible name, not `exerciseId`, because a renamed exercise keeps its old ID.
- Default body parts come from the name rules in `progress-metrics.js` and list only the main movers. Changes made in the app are saved under `form-muscles-v1` and included in backups.
- Run `node tests/progress.cjs` to check the scoring. It needs only Node.js.

## Instructions and measurements

- `exercise-guides.js` holds the instructions for the Day A, B, and C exercises, by name. Pictures come from RepDB (`rep`, needs a connection) or are drawn in the file (`draw`). Other exercises use the closest RepDB match.
- Measurements on the Progress page, such as the forward fold, are saved under `form-checks-v1` and included in backups. The list is `CHECKS` in `progress-metrics.js`.
- Loaded stretches count under Flexibility, not under a muscle, so they don't distort its strength rate.

## Browser checks

Run `node tests/sessions.cjs` with Node.js 22 or later and Chrome or Edge installed. Nothing else is needed. Set `CHROME_PATH` if the browser isn't found, and `SHOTS` to a folder to save screenshots. The suite uses a temporary browser profile, serves the app locally, and tests real session, persistence, history, backup, migration, and responsive flows. Guide requests are stubbed; it does not validate the external RepDB service.

Both pages share `form.css`. When it, `progress-metrics.js`, or `exercise-guides.js` changes, raise the `?v=` number in both pages so phones don't keep the old copy.
