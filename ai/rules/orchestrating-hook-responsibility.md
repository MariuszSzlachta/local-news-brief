# Delegate work from orchestration hooks

An orchestration hook composes other hooks, actions, selectors, and mapping functions. It can select a branch, call the chosen operation, sequence effects, and expose state or event handlers. Implement a data transformation, iteration, network request, or rendered state in a unit with that responsibility and call it from the composition point.

The lint rule checks calls to the global network APIs, named collection transforms, explicit loops, and JSX inside named `use…` arrow functions and their callbacks. Calls to injected operations are allowed. At review, trace each branch to the unit that performs the work and check the caller's success and failure cases.
