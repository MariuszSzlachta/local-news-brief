# Give a presentation component one contract

A `*.component.tsx` or `*.form.tsx` unit renders a single presentation contract. State selection between a screen's loader and form belongs in its `*.view.tsx` composition. The form owns its field interaction and feedback. Variations within a contract, such as an optional error message or icon, are part of that component.

The lint rule checks global network calls and selection between a loading root and a form root. Loading roots are `progress` and names ending in `Loader`, `Loading`, `Spinner`, or `Skeleton`. Form roots are `form` and names ending in `Form`. The selection check covers returned branches, ternaries, and JSX siblings guarded by opposite values of the same boolean. The substitution check belongs to tests and review. For a replacement, exercise the same valid props, callbacks, accessibility behavior, and ownership of side effects through the existing caller.
