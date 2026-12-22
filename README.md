# lmu_enduro_strategist
Strategy optimizer for endurance races in Le Mans Ultimate. Open the calculator at [nitin95.github.io/lmu_enduro_strategist](https://nitin95.github.io/lmu_enduro_strategist).

## How to use

1. **Enter race details in Race Parameters.** Set the event duration, lap time, usage mode, and the fuel/VE values that match your car and race.
2. **Enter clean lap times in VE & Fuel.** For each usage row you plan to use, enter a representative clean lap time: Full Push and the available +1 to +4 lap-save rows. Avoid laps affected by traffic, mistakes, or incidents. The solver requires a valid positive lap time for each row you edit.
3. **Run the solver and review the results.** Select **Run Strat Solver**. Available plans appear under Computed Strategy; a plan that cannot be computed is omitted. Plan A is the full-push benchmark, Plan B searches for a fuel-saving plan with the same stop count, and Plan C searches for a plan with one fewer stop. Check Solver Debug for progress and diagnostic logs.
4. **Open your preferred plan in Strategy Editor.** Select its Plan button under Computed Strategies, then choose **Open Strategy Editor**. Review and adjust stint lengths, usage targets, fuel targets, and tire changes as needed.
5. **Check feasibility before exporting.** The editor should report **Fuel and timing targets are feasible.** Resolve any displayed fuel or timing errors, and make sure there is no event-coverage warning; the strategy needs to cover the event duration plus the final lap. Check that each stint has a positive whole-number lap count and that its fuel target fits within the available tank capacity. 

    **VERY IMPORTANT:** Ensure tire swaps are correctly configured, as the planner doesn't do a very good job with allocating tires properly yet. 

6. **Export the strategy to Markdown.** In Strategy Editor, select **Export strategy (.md)**. The downloaded Markdown file contains the race settings, usage and lap-time data, stints, and pit stops.

Strategies are estimates and guidelines, not guaranteed race outcomes. Validate the plan against your conditions in-game; tire wear is not currently modeled.
